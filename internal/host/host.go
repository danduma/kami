// Package host composes a single personal computer with many durable v4 sessions.
package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"kami/harness/clock"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	accountfiles "kami/extensions/accounts"
	"kami/extensions/catalog"
	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/assembly"
	"kami/harness/attachments"
	"kami/harness/content"
	"kami/harness/failure"
	"kami/harness/interaction"
	"kami/harness/memory"
	"kami/harness/recall"
	"kami/harness/schedule"
	"kami/harness/session"
	"kami/harness/sessionsearch"
	"kami/harness/skills"
	"kami/harness/tools"
	"kami/internal/accountplugins"
	"kami/internal/accountsettings"
	"kami/internal/activity"
	"kami/internal/appmarket"
	"kami/internal/approvals"
	"kami/internal/apps"
	"kami/internal/authorization"
	"kami/internal/board"
	"kami/internal/channels"
	"kami/internal/cliagents"
	"kami/internal/cliagents/tasks"
	"kami/internal/config"
	"kami/internal/connectors"
	"kami/internal/credentials"
	"kami/internal/documents"
	"kami/internal/durablefs"
	"kami/internal/engineadapters/nativehost"
	"kami/internal/executor"
	"kami/internal/hostload"
	"kami/internal/hostruntime"
	"kami/internal/httpapi"
	"kami/internal/inputattachments"
	"kami/internal/mcpclient"
	"kami/internal/modelauth"
	"kami/internal/modelsettings"
	"kami/internal/plugins"
	"kami/internal/proactive"
	"kami/internal/programs"
	"kami/internal/responsesocket"
	"kami/internal/scheduled"
	"kami/internal/selfchange"
	"kami/internal/sessionmeta"
	"kami/internal/speech"
	"kami/internal/themes"
	"kami/internal/topics"
	mcpconfig "kami/mcp"
	"kami/plugin"
	imageproviders "kami/providers/image"
	"kami/providers/image/codex"
	"kami/providers/model/mainmodel"
	webproviders "kami/providers/web"
	builtin "kami/providers/web/builtin"
	"kami/web"
)

type Ready struct {
	RunID      string `json:"runId"`
	APIVersion string `json:"apiVersion"`
}

// Run starts a Controller-managed Host after validating its startup configuration.
func Run(ctx context.Context, c config.Config) error {
	if err := c.ValidateHost(); err != nil {
		return err
	}
	return run(ctx, c, func(options web.Options) (web.SearchProvider, error) {
		return webproviders.New(webproviders.Default, options)
	}, builtin.Fetcher{})
}

func sessionLogRoot(dataRoot string) string {
	return filepath.Join(dataRoot, skills.UserDSHHomeDir, "sessions")
}

func run(ctx context.Context, c config.Config, newSearchProvider web.Factory, fetch tools.WebFetcher) error {
	sim, err := openSimulation()
	if err != nil {
		return err
	}
	where := sim.place()
	root := where.data
	if err := durablefs.EnsureDirectory(root); err != nil {
		return err
	}
	if err := seedDevelopmentDependencies(filepath.Join(root, "workspaces", "apps"), os.Getenv("KAMI_DEV_NODE_MODULES")); err != nil {
		return fmt.Errorf("initialize development dependencies: %w", err)
	}
	mode := "container"
	if c.Host.DataMounted {
		mode = "mounted"
	}
	builder, err := sim.builder(mode)
	if err != nil {
		return err
	}
	homes, err := sim.homes(ctx, root)
	if err != nil {
		return fmt.Errorf("open persistent home: %w", err)
	}
	if err := homes.adopt(); err != nil {
		return err
	}
	metadata := &sessionmeta.Store{Root: sessionmeta.Directory(root)}
	var connectorRef atomic.Pointer[connectors.Service]
	shells := &chatShells{}
	builder.SessionEnvironment = func(id string) []string {
		environment := metadata.Environment(id)
		record, err := metadata.Read(id)
		if service := connectorRef.Load(); service != nil && err == nil && record.OwnerScope == "personal" {
			environment = append(environment, service.Environment()...)
		}
		if err == nil && record.OwnerScope == "personal" && sim == nil {
			environment = append(environment, shells.environment(id, (cliagents.Folders{Root: root}).ToolSocket())...)
		}
		return environment
	}
	var channelRef atomic.Pointer[channelHosts]
	ownSession := func(id string) bool { return ownsSession(metadata, channelRef.Load(), id) }
	builder.HomeEnvironment = func(id string) []string { return homes.environment(ownSession(id)) }
	if sim == nil {
		builder.BrowserProfiles = homes.browserProfiles()
		if err := executor.ReleaseBrowserProfiles(builder.BrowserProfiles); err != nil {
			slog.Warn("release the browser profiles of the last container", "error", err)
		}
	}
	search := &hostWebSearch{defaultFactory: newSearchProvider}
	imageGeneration := &hostImageGeneration{}
	dshHome := filepath.Join(root, skills.UserDSHHomeDir)
	zone := openOwnerZone(filepath.Join(dshHome, "storages", "owner-zone"))
	credentialStore, err := credentials.Open(filepath.Join(dshHome, credentials.Filename), credentials.Options{Watch: true})
	if err != nil {
		return err
	}
	defer credentialStore.Close()
	safe, err := openSafeStart(filepath.Join(dshHome, "storages", "safe-start"), os.Getenv("KAMI_SAFE_START") == "1")
	if err != nil {
		return fmt.Errorf("start without what was added: %w", err)
	}
	if safe.resting() {
		slog.Warn("Kami starts without the plugins that were added, and scheduled tasks wait")
	}
	marketURL := os.Getenv("KAMI_PLUGIN_CATALOG_URL")
	if marketURL == "" {
		marketURL = catalog.DefaultURL
	}
	market := catalog.NewRemote(marketURL)
	account, newAccount, err := openAccountSettings(ctx, dshHome, c.Host.AccountID, credentialStore)
	if err != nil {
		return fmt.Errorf("open account settings: %w", err)
	}
	if err := sim.useModel(ctx, account); err != nil {
		return fmt.Errorf("use the simulated model: %w", err)
	}

	if err := seedSkillCreator(dshHome, where.agentsHome); err != nil {
		return fmt.Errorf("initialize skill-creator: %w", err)
	}
	appStore, err := apps.Open(filepath.Join(dshHome, "apps", "apps.sqlite"), filepath.Join(root, "workspaces", "apps"))
	if err != nil {
		return fmt.Errorf("open apps: %w", err)
	}
	defer appStore.Close()
	appStore.UseKeys(credentialStore)
	appStore.LegacyMarket = func(id string) bool { return installedEarlier(account, id) }
	if sim == nil { // On the owner's computer there is no sandbox.
		appStore.Look = appCheck{private: dshHome, node: "/usr/local/bin/node", sdk: "/kami/apps/sdk", browser: hostBrowser(), programs: builder}.look
	}
	appMarket := appmarket.New(ctx, appStore, account, os.Getenv("KAMI_APP_CATALOG_URL"))
	defer appMarket.Close()
	go appMarket.Run()

	if err := seedAppBuilder(dshHome, where.agentsHome); err != nil {
		return err
	}
	if err := seedPluginBuilder(dshHome, where.agentsHome); err != nil {
		return fmt.Errorf("initialize plugin-builder: %w", err)
	}
	if err := seedReflection(dshHome); err != nil {
		return fmt.Errorf("initialize self-reflection: %w", err)
	}
	if err := seedThemeSkill(dshHome); err != nil {
		return fmt.Errorf("initialize chat-themes: %w", err)
	}
	if err := seedWorkSkills(dshHome, where.agentsHome); err != nil {
		return fmt.Errorf("initialize finding-on-the-web: %w", err)
	}
	if err := seedAgentGuide(dshHome); err != nil {
		return fmt.Errorf("initialize choosing-agents: %w", err)
	}
	if err := seedKamiDeveloper(dshHome, where.agentsHome); err != nil {
		return fmt.Errorf("initialize kami-developer: %w", err)
	}
	images := attachments.Store{API: attachments.LocalObjectAPI{Root: dshHome}}
	files := attachments.FileStore{Root: dshHome}
	requestImages := &attachments.RequestImages{Store: images, MaxWidth: 2048, MaxHeight: 2048, MaxBytes: 4 << 20}
	transport := responsesocket.New(http.DefaultTransport.(*http.Transport).Clone())
	// The agent deliberately uses the deployment's configured HTTP(S) proxy.
	defer transport.CloseIdleConnections()
	model := mainmodel.Model{Images: requestImages, ImageAccessPath: images.ImageHostPath, Transport: sim.record(transport)}
	models := &hostModels{base: model, account: account, scores: measuredModels()}
	models.refresh()
	builder.WebFetcher, builder.WebSearcher = sim.web(fetch, search)
	builder.ImageAttachments = images
	builder.ImageInputEnabled = true
	// Image generation is currently supplied by CLI plugins. Keep the native
	// implementation and stored settings available for future composition.
	const builtinImageGenerationEnabled = false
	if builtinImageGenerationEnabled {
		builder.ImageGenerator = imageGeneration
	}
	pages, err := board.Open(filepath.Join(dshHome, "storages", "board.json"))
	if err != nil {
		return err
	}
	made, err := documents.Open(filepath.Join(dshHome, "storages", "documents.json"))
	if err != nil {
		return err
	}
	presented := func(chat, folder string, files []sessionformat.PresentedFile) {
		if err := made.Add(documents.Delivery{Chat: chat, Folder: folder, Files: files}); err != nil {
			slog.Warn("remember a document", "error", err)
		}
	}
	// cmd/codex-images runs the Codex CLI that is signed in on this computer.
	if url := os.Getenv("KAMI_CODEX_IMAGES_URL"); url != "" {
		builder.ImageGenerator = codexImages{codex.New(url)}
	}
	builder.ImageSaved = func(ref content.ImageAttachment, prompt string) {
		if err := pages.AddMedia(board.Media{ID: ref.ID, Prompt: prompt, Width: ref.Width, Height: ref.Height}); err != nil {
			slog.Warn("record created picture", "error", err)
		}
	}
	pluginStreams := plugin.NewStreamHub()
	native := &hostruntime.NativeHost{PluginStreams: pluginStreams, UserID: c.Host.AccountID, Mode: "host", StartedAt: time.Now().UTC(), ReserveScheduleModel: models.reserve}
	announceApps(appStore, native)
	firm := openCompany(dshHome, appStore, native)
	maps := newMapDesk(appStore)
	defer firm.Shared.Close()
	looks := themes.New(filepath.Join(root, "workspaces", "themes"), filepath.Join(dshHome, "storages", "chat-themes.json"))
	looks.Changed = func() { native.PublishHostEvent("themes.changed", struct{}{}) }
	desk, err := openApprovals(filepath.Join(dshHome, "approvals.sqlite"), native, pages)
	if err != nil {
		return fmt.Errorf("open approvals: %w", err)
	}
	closeDesk := sync.OnceFunc(func() {
		finish, done := context.WithTimeout(context.Background(), 10*time.Second)
		defer done()
		if err := desk.Close(finish); err != nil {
			slog.Error("close approvals", "error", err)
		}
	})
	defer closeDesk()
	noted, err := activity.Open(filepath.Join(dshHome, "activity.sqlite"))
	if err != nil {
		return fmt.Errorf("open what Kami did: %w", err)
	}
	defer noted.Close()
	did := &activityLog{Log: noted, publish: native.PublishHostEvent, approvals: desk.Service}
	// What a chat that the owner does not see in Kami asks for appears in the main one.
	business := func() bool { return account.Snapshot().Kind == accountsettings.Business }
	mainOrigin := func() approvals.Origin { return approvals.Origin{Chat: account.Snapshot().MainSessionID} }
	var backgroundRef atomic.Pointer[backgroundService]
	noteBackgroundChange := func() {
		if background := backgroundRef.Load(); background != nil {
			if err := background.changed(); err != nil {
				slog.Warn("record proactive information change", "error", err)
			}
		}
	}
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	restored := make(chan struct{})
	go func() {
		defer close(restored)
		homes.restore(runCtx)
	}()
	defer func() { cancel(); <-restored }()
	commonAuthorization := authorization.New(credentialStore)
	modelOAuth := modelauth.New(credentialStore, commonAuthorization, nil)
	defer modelOAuth.Close()
	models.oauth = modelOAuth
	opened := make(chan struct{}, 1)
	native.ClientOpened = func() {
		select {
		case opened <- struct{}{}:
		default:
		}
	}
	go models.keepReady(runCtx, opened, native.Watched)
	modelSurface := authorization.NewScopedSurface(runCtx, commonAuthorization, func() { models.refresh() }, func(key string) bool { return strings.HasPrefix(key, "model/oauth-") })
	defer modelSurface.Close()
	wakeShipping := make(chan struct{}, 1)
	capabilitiesChanged := func() {
		native.WakeSessions()
		noteBackgroundChange()
		desk.signInsChanged()
		select {
		case wakeShipping <- struct{}{}:
		default:
		}
	}
	mcpManager := mcpclient.NewManager(runCtx, mcpclient.ManagerOptions{Authorization: commonAuthorization, Credentials: credentialStore, Images: images, CWD: root, Changed: capabilitiesChanged, Approvals: desk.Service, Connection: mcpclient.ConnectionOptions{Environment: homes.owner.environment}})
	defer mcpManager.Close()
	chatConnections := connectChatOptions(native, metadata)
	connectorPlugins, err := accountplugins.Load(accountplugins.Options{Shipped: accountfiles.Files, Folder: filepath.Join(dshHome, "connectors", "plugins"), Projects: filepath.Join(root, "workspaces", "plugins"), Node: "/usr/local/bin/node", Private: dshHome, Programs: builder, Resting: safe.resting()})
	if err != nil {
		return fmt.Errorf("load the plugins for accounts: %w", err)
	}
	safe.onEnd(func(context.Context) error { return connectorPlugins.Resume() })
	connectorService, err := connectors.Open(runCtx, connectors.Options{
		Path: filepath.Join(dshHome, "connectors", "connectors.sqlite"), Credentials: credentialStore, Authorization: commonAuthorization, MCP: mcpManager, Changed: capabilitiesChanged, Transport: sim.google(),
		Approvals: desk.Service, CallTool: mcpManager.CallTool, Made: did.made, Chat: chatConnections, Notify: connectorNotify(backgroundRef.Load), MainChat: func() string { return mainOrigin().Chat },
		Removing: appStore.RemoveConnectionGrants, RemovePlugin: connectorPlugins.Remove, Publication: connectorPlugins.Publication,
		PostChanged: func(chat string) {
			if err := native.DraftsChanged(chat); err != nil {
				slog.Error("tell the chat about its posts", "session", chat, "error", err)
			}
		},
		PostNews: func(ctx context.Context, chat, id, text string) error {
			return native.DeliverOutcome(ctx, chat, uuid.NewSHA1(uuid.NameSpaceOID, []byte("post/"+id)).String(), text, true)
		},
	})
	if err != nil {
		return fmt.Errorf("open connectors: %w", err)
	}
	connectorRef.Store(connectorService)
	defer connectorService.Close()
	desk.posts = connectorService
	pluginMaking := &pluginMaker{Plugins: connectorPlugins, connectors: connectorService, approvals: desk.Service}
	pluginMaking.register()
	beside, err := programs.Open(programs.Options{Folder: filepath.Join(dshHome, "programs"), Keeper: selfchange.NewKeeper(filepath.Join(dshHome, "keeper")), Accounts: connectorService, Approvals: desk.Service})
	if err != nil {
		return fmt.Errorf("open the programs beside Kami: %w", err)
	}
	desk.connections, desk.servers = connectorService.List, mcpManager.ListViews
	did.connections = connectorService.List
	desk.models = func() []signInState { return modelSignIns(account, modelOAuth) }
	desk.mainChat = func() string { return mainOrigin().Chat }
	// Plugins run on the image's Node and pnpm, whatever the owner installs.
	extensions, err := plugins.NewManager(runCtx, plugins.ManagerConfig{
		Directory: filepath.Join(dshHome, "plugins"),
		Runtime: plugins.RuntimeConfig{Streams: pluginStreams, UserID: c.Host.AccountID, HostID: c.Host.RunID, Authorization: commonAuthorization, Credentials: credentialStore, Node: "/usr/local/bin/node", Main: "/kami/cordis/src/main.mjs", Environment: homes.owner.environment, DSHHome: dshHome, MCP: mcpManager, Skills: builder.Skills, Workspace: root,
			ProactiveChanged: func() error {
				if background := backgroundRef.Load(); background != nil {
					return background.changed()
				}
				return errors.New("proactive service is not ready")
			},
			ProactiveNotify: func(event proactive.PluginEvent) (proactive.EventReceipt, error) {
				if background := backgroundRef.Load(); background != nil {
					return background.service.Notify(event)
				}
				return proactive.EventReceipt{Reason: "not-ready"}, nil
			}},
		PackageMain: "/kami/cordis/src/package-main.mjs", PNPM: "/usr/local/bin/pnpm", Changed: capabilitiesChanged,
	})
	if err != nil {
		return err
	}
	defer extensions.Close()
	chatConnections.Authorization = extensions.Authorization
	presets := newHostPresetRegistry(extensions.PresetCatalog, mcpManager.PresetCatalog)
	builder.Skills.Providers = extensions.Skills
	native.PluginsChanges = extensions.Changes
	native.MCPChanges = mcpManager.Changes
	scheduleStore := schedule.FileStore{Path: filepath.Join(dshHome, "storages", "schedule.json")}
	did.schedules = scheduleStore.Load
	var planned *scheduled.Tasks
	native.Schedule, err = schedule.NewHostService(scheduleStore, native.PrepareSchedule, func(ctx context.Context, sid, text string) (string, error) {
		id, err := native.DeliverSchedule(ctx, sid, text)
		if err == nil {
			for _, path := range planned.Reminded(text) {
				slog.Info("task.started", "note", path, "session", sid)
			}
		}
		return id, err
	})
	if err != nil {
		return err
	}
	native.Schedule.SetDestinationCreator(native.EnsureScheduleDestination)
	claims := &sessionformat.ProcessClaims{}
	atWorkspace := func(cwd string) sessionformat.FileStore {
		return sessionformat.FileStore{Root: sessionLogRoot(root), ProjectCWD: cwd, Claim: claims.Acquire}
	}
	resolveStore := func(ctx context.Context, sid string) (sessionformat.FileStore, error) {
		header, err := findHostSession(ctx, root, sid)
		return atWorkspace(header.CWD), err
	}
	native.PrepareMain = func(ctx context.Context, sid, locale string) error {
		if _, err := findHostSession(ctx, root, sid); err == nil {
			return nil
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}
		preset, err := presets.Resolve(ctx, "")
		if err != nil {
			return err
		}
		return ensureMainJournal(ctx, root, sid, locale, claims.Acquire, preset.ID())
	}
	native.WorkspaceForSession = func(sid string) string {
		header, _ := findHostSession(context.Background(), root, sid)
		return header.CWD
	}
	native.Archived = func(sid string) (bool, error) {
		store, err := resolveStore(context.Background(), sid)
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		return archivedChat(store, sid)
	}
	native.SaveArchive = func(ctx context.Context, sid string) error {
		store, err := resolveStore(ctx, sid)
		if err != nil {
			return err
		}
		return archiveChat(ctx, store, sid)
	}
	reads, err := openReadState(filepath.Join(dshHome, "storages", "readstate.json"), native, func(ctx context.Context, sid string) (string, error) {
		store, err := resolveStore(ctx, sid)
		if err != nil {
			return "", err
		}
		return store.Path(sid)
	})
	if err != nil {
		return err
	}
	var cliAgents atomic.Pointer[hostCLIAgents]
	conversations := newHostConversations(account, metadata, cliAgents.Load, models, native.PublishHostEvent, func(id string) string {
		if native.WorkspaceForSession == nil {
			return ""
		}
		return native.WorkspaceForSession(id)
	})
	conversations.questions, err = openChatQuestions(filepath.Join(root, ".dsh", "storages", "chat-questions.json"), native.PublishHostEvent,
		func(ctx context.Context, chat, id, text string) error {
			return native.DeliverTaskOutcome(ctx, chat, "owner", uuid.NewSHA1(uuid.NameSpaceOID, []byte(id)).String(), text, false)
		})
	if err != nil {
		return err
	}
	desk.Register(removeAgentAccountKind, removeAgentAccount(cliAgents.Load))
	chatDeleted := native.SessionDeleted
	native.SessionDeleted = func(id string) error {
		shells.deleted(id)
		return errors.Join(executor.RemoveChatBrowser(context.Background(), homes.browserProfiles(), id, homes.owner.environment), chatDeleted(id), cliAgents.Load().chatDeleted(id), conversations.chatDeleted(id), conversations.questions.Withdraw(id, true), reads.deleted(id), connectorService.ForgetPosts(id))
	}
	var titles journalCache[string]
	var topicService *topics.Service
	topicVisible := func(id string) bool {
		if _, ok := appOfChat(appStore, id); ok {
			return true // Archiving a topic does not take its Apps away.
		}
		if topicService == nil {
			return true
		}
		visible, err := topicService.ChatVisible(id)
		return err != nil || visible // Only an archived topic hides a chat, never a failed read.
	}
	native.ReadTitle = func(sid string) string {
		if native.IsMainSession(sid) {
			return pages.CalledName()
		}
		if topic, ok := primaryTopic(topicService, sid); ok {
			return topic.Title
		}
		if app, ok := appOfChat(appStore, sid); ok {
			return app.Title
		}
		load := func() (string, error) {
			window, err := native.SessionHistoryWindow(context.Background(), sid, sessionformat.HistoryRequest{Kind: sessionformat.HistoryState})
			var title string
			if err == nil {
				_ = json.Unmarshal(window.Views["title"], &title)
			}
			return title, err
		}
		if _, live := native.Session(sid); !live {
			if store, err := resolveStore(context.Background(), sid); err == nil {
				if path, err := store.Path(sid); err == nil {
					title, _ := titles.read(path, load)
					return title
				}
			}
		}
		title, _ := load()
		return title
	}
	native.SaveTitle = func(sid, title string) error {
		runtime, ok := native.Session(sid)
		if !ok {
			return hostruntime.ErrHostSessionAbsent
		}
		return runtime.SetInitialTitle(context.Background(), title)
	}
	native.Schedule.SetSessionTargetCheck(native.ValidateScheduleDestination)
	native.Schedule.ConfigureDelivery(schedule.Limits{
		HistoryDays: c.Schedule.DeliveryHistoryDays, HistoryRecords: c.Schedule.DeliveryHistoryRecords,
		NewSessionIntervalSeconds: c.Schedule.NewSessionIntervalSeconds,
	}, native.ObserveScheduleExecution, native.NotifyScheduleChange)
	native.ReadSessionHeader = func(ctx context.Context, sid string) (sessionformat.Header, error) {
		return findHostSession(ctx, root, sid)
	}
	native.SessionLogInfo = func(sid string) (os.FileInfo, error) {
		store, err := resolveStore(context.Background(), sid)
		if err != nil {
			return nil, err
		}
		path, err := store.Path(sid)
		if err != nil {
			return nil, err
		}
		return os.Stat(path)
	}
	native.ReadSession = func(ctx context.Context, sid string) (sessionformat.PhysicalArtifact, error) {
		store, err := resolveStore(ctx, sid)
		if err != nil {
			return sessionformat.PhysicalArtifact{}, err
		}
		return store.ReadArtifact(ctx, sid)
	}
	indexedHistory := &sessionformat.FileHistoryReader{Configure: func(s *sessionformat.LiveSession) error {
		_, err := interaction.RegisterQuestionProjection(s)
		return err
	}}
	native.ReadHistory = func(ctx context.Context, sid string, request sessionformat.HistoryRequest) (sessionformat.HistoryWindow, error) {
		store, err := resolveStore(ctx, sid)
		if err != nil {
			return sessionformat.HistoryWindow{}, err
		}
		return indexedHistory.Read(ctx, store, sid, request)
	}

	native.List = func(ctx context.Context, cursor string, limit int) (sessionformat.SessionListPage, error) {
		return listHostSessions(ctx, root, cursor, limit, topicVisible)
	}
	native.LatestSession = func(ctx context.Context) (sessionformat.SessionListPage, error) {
		return latestHostSession(ctx, root, topicVisible)
	}
	accountMemory := memory.NewFolder(filepath.Join(root, "memory"))
	accountMemory.State = filepath.Join(dshHome, "storages", "clashes.json")
	if err := accountMemory.Prepare(); err != nil {
		slog.Error("prepare the memory folder", "error", err)
		failure.Report(runCtx, err, "preparing the memory folder")
	}
	fixedChats := topicChats{
		native: native, root: root, claim: claims.Acquire, preset: func(ctx context.Context) (string, error) {
			binding, err := presets.Resolve(ctx, "")
			if err != nil {
				return "", err
			}
			return binding.ID(), nil
		},
	}
	topicService = topics.New(accountMemory, filepath.Join(dshHome, "storages", "topics.json"), fixedChats)
	if err := topicService.Prepare(ctx); err != nil {
		slog.Error("prepare topics", "error", err)
		failure.Report(runCtx, err, "preparing the topics")
	}
	if err := accountMemory.KnowNotes(); err != nil {
		slog.Error("remember the first notes", "error", err)
		failure.Report(runCtx, err, "remembering the first notes")
	}
	planned, err = scheduled.New(accountMemory, topicService, native.Schedule, filepath.Join(dshHome, "storages"))
	if err != nil {
		return err
	}
	desk.taskTitles = planned.Titles
	firm.connect(desk.Service, planned, topicService, connectorService, func() string { return mainOrigin().Chat })

	// Goals and channels take the same topics as schedules do.
	checkTopic := func(slug string) error { _, err := topicService.Active(slug); return err }
	pages.CheckTopic = checkTopic
	placeApps(appStore, topicService)
	appChats := openAppChats(ctx, appStore, native, fixedChats)
	appChats.agents = cliAgents.Load

	forgotten, err := sessionformat.OpenForgotten(filepath.Join(dshHome, "storages", "forgotten.json"))
	if err != nil {
		return err
	}
	filing := &chatFiling{chats: appChats, topics: topicService, forgotten: forgotten, judge: models.judge, pending: make(chan newChat, 16)}
	if sim == nil {
		appStore.NewChat = filing.appCreated
	}
	history, err := sessionsearch.Open(ctx, where.searchIndex, c.Host.AccountID, sessionsearch.Source{
		List: native.List, Snapshot: historySnapshot(native), Title: native.ReadTitle, Forgotten: forgotten.Cuts,
	})
	if err != nil {
		return fmt.Errorf("open Host session search index: %w", err)
	}
	defer history.Close()
	// Every search synchronizes again, so this only saves the first one from
	// waiting, and must not hold up a Host with many chats.
	indexed := make(chan struct{})
	go func() {
		defer close(indexed)
		if err := history.Sync(runCtx); err != nil && runCtx.Err() == nil {
			slog.Error("sync Host session search index", "error", err)
			failure.Report(runCtx, err, "indexing the chats")
		}
	}()
	defer func() { cancel(); <-indexed }()
	collected := make(chan struct{})
	go func() {
		defer close(collected)
		if err := collectDocuments(runCtx, root, made); err != nil && runCtx.Err() == nil {
			slog.Error("collect earlier documents", "error", err)
			failure.Report(runCtx, err, "collecting earlier documents")
		}
	}()
	defer func() { cancel(); <-collected }()
	// Without a recovery service, as in a simulation, it says what is missing.
	folders := cliagents.Folders{Root: root}
	self, err := openSelf(selfOptions{Folder: filepath.Dir(folders.Changes()), Keeper: selfchange.NewKeeper(filepath.Join(dshHome, "keeper")), Tools: selfchange.NewToolchain(folders.ChangeTools()),
		Approvals: desk, Native: native, Chats: fixedChats, Topics: topicService, Agents: cliAgents.Load, Cuts: forgotten.Cuts, Resting: safe.resting, Team: business})
	if err != nil {
		return err
	}
	learned := &lessons{store: &proactive.LessonStore{Path: filepath.Join(dshHome, "storages", "lessons.json")}, folder: accountMemory, desk: desk.Service,
		chat: func(ctx context.Context, id string) ([]sessionformat.Event, error) {
			artifact, err := native.SessionArtifact(ctx, id)
			if err == nil && !readableHostSession(artifact.Header) {
				err = os.ErrNotExist // The owner cannot open it.
			}
			return sessionformat.ModelEvents(artifact.Events, forgotten.Cuts(id)), err
		},
		name:  func(chat string) string { return native.ReadTitle(chat) },
		topic: func(slug string) (string, error) { topic, err := topicService.Get(slug); return topic.Title, err },
		ask: func(ctx context.Context, instructions, text string) (string, error) {
			return models.judge(ctx, mainOrigin().Chat, instructions, text)
		},
		published: did.changed,
	}
	learned.register()
	desk.lessons, did.lessons = learned, learned
	forget := &forgetting{lessons: learned, root: root, folder: accountMemory, chats: forgotten, native: native, topics: topicService, claim: claims.Acquire, invalidated: conversations.invalidate,
		pages: pages, background: backgroundRef.Load,
		desk: desk.Service, main: func() string { return mainOrigin().Chat }, changed: noteBackgroundChange, cli: func() cliForgetter {
			if agents := cliAgents.Load(); agents != nil {
				return &cliCopies{engine: agents.Engine}
			}
			return nil
		}}
	forget.register()
	taskApproval := taskApprovals{planned: planned, requests: desk.Get, tasks: new(atomic.Pointer[tasks.Service])}
	assembleRuntime := func(sid, workspace, preset string, unattended bool) (*hostruntime.NativeRuntime, error) {
		ownerRecord, err := sessionmeta.Read(root, sid)
		if err != nil {
			return nil, err
		}
		personal := ownerRecord.OwnerScope == "personal"
		messageAccepted := func() {
			if personal {
				noteBackgroundChange()
			}
		}
		var runtime *hostruntime.NativeRuntime
		scope := func(ctx context.Context) connectors.Scope {
			scope := connectors.Scope{All: personal, ReadOnly: !personal, Unattended: unattended, Workspace: workspace, Brief: true}
			switch {
			case personal && unattended:
				scope.Origin = mainOrigin()
				scope.Origin.Note = backgroundNote
				taskApproval.holdBackground(&scope, backgroundRef.Load().asks())
			case personal:
				scope.Origin.Chat = sid
				if turn := runtime.OpenTurn(); turn != 0 {
					scope.Origin.Task = turnTask(turn)
				}
				taskApproval.hold(&scope, taskApproval.ofTurn(runtime.OpenTurnEvents()))
			}
			return scope
		}
		var remember func([]sessionformat.PresentedFile)
		if personal {
			remember = func(files []sessionformat.PresentedFile) { presented(sid, workspace, files) }
		}
		persona := &chatPersona{pages: pages}
		prompt := assembly.DefaultCoreSystemPrompt // In channels, which other people read.
		if personal {
			prompt = kamiPrompt
		}
		runtime = &hostruntime.NativeRuntime{
			Factory: assembly.NativeFactory{
				TimeZone:           knownZone,
				Presets:            presets,
				EverydayTools:      everydayTools,
				Presented:          remember,
				RecallPolicySource: sim.recallPolicy,
				RecallTurn: func(ctx context.Context, id string, turn recall.Turn) recall.Turn {
					if !personal {
						turn.Audience = "channel"
						return turn
					}
					return recallPlace(accountMemory, id, native.IsMainSession(id), pages, sim.recallTurn(id, turn), topicService)
				},
				Storage: executor.NativeFileStorage{Store: atWorkspace(workspace), SessionID: sid},
				Builder: builder, Model: model, ResolveTurnModel: func(context.Context) (agent.TurnModel, error) {
					nativeRoute := func() (agent.TurnModel, error) {
						if native.IsMainSession(sid) {
							return models.backgroundRoute(sid)
						}
						return models.route(sid)
					}
					switch {
					case !personal:
						return nativeRoute() // Channels keep their native coordinator.
					case unattended:
						return conversations.backgroundTurnModel(sid, nativeRoute)
					}
					return conversations.turnModel(sid, nativeRoute)
				}, ResolveSelectedModel: models.selected,
				PresetToolProviders: map[string]assembly.NativePresetToolProvider{
					"app": func(ctx context.Context, identity assembly.NativeRuntimeIdentity, session *sessionformat.LiveSession, resources assembly.Resources) ([]agent.Tool, error) {
						tools, err := newAppToolProvider(appStore, maps, func() approvals.Origin { return scope(ctx).Origin })(ctx, identity, session, resources)
						if personal {
							tools = append(tools, pluginTool{maker: pluginMaking, scope: scope}, companyTool{desk: firm, scope: scope, author: "Kami"}, programTool{programs: beside, scope: scope})
						}
						return tools, err
					},
				},
				ToolSource: extensions.Tools, PromptSource: extensions.AssemblePrompt, ToolInvocationSource: extensions.ToolInvocations,
				ExtensionScope: func() assembly.NativeExtensionScope {
					return mcpManager.NewGuardedScope(desk.guard(mcpManager, connectorService, scope)).OnCalled(did.called(func(ctx context.Context) approvals.Origin { return scope(ctx).Origin }))
				},
				ContextSource: func(ctx context.Context, id string) ([]agent.RuntimeContextSection, error) {
					record, err := metadata.Read(id)
					text := record.Context.Text
					if err != nil {
						return nil, err
					}
					var sections []agent.RuntimeContextSection
					if personal {
						for _, section := range pages.Sections() {
							if section.Name == "goals" || usesKamiPrompt(ctx) && (section.Name == "name" || section.Name == "personality") {
								continue
							}
							sections = append(sections, section)
						}
					}
					if text != "" {
						sections = append(sections, agent.RuntimeContextSection{Name: "session-context", Text: text, Source: "builtin:session-context"})
					}
					if personal && business() {
						sections = append(sections, agent.RuntimeContextSection{Name: "memory:business", Text: businessAccount, Source: "builtin:memory"})
					}
					if personal {
						sections = append(sections, firm.section(ctx)...)
						sections = append(sections, cliAgents.Load().agentSections()...)
						sections = append(sections, appChats.section(ctx, id)...)
						sections = append(sections, taggedApps(ctx, appStore, runtime)...)
					}
					return sim.sections(id, append(sections, homes.sections(ownSession(id))...)), nil
				},
				Provider: "unconfigured", ModelID: "unconfigured", SystemPrompt: prompt, PromptVariables: persona.variables, PromptIdentity: persona.begin,
				Limits: agent.Limits{MaxSteps: 256, MaxToolCalls: 512, MaxModelCalls: 320, MaxParallelToolCalls: 4,
					ContextWindowTokens: config.ModelContextWindow, ReservedOutputTokens: 16 * 1024, ContextHeadroomTokens: 8 * 1024},
				Schedule: native.Schedule, Tasks: planned, TasksReadOnly: unattended, FileAttachments: files, Memory: accountMemory, MemoryCalendar: connectorService.Calendar(connectors.Scope{All: personal}), SessionSearch: history, Forgotten: forgotten,
				MemoryPlace: func(id string) string {
					if native.IsMainSession(id) {
						return "Main chat"
					}
					return native.ReadTitle(id)
				},
				MemoryForget: func(ctx context.Context, path string, phrases []string) (any, error) {
					return forget.ask(ctx, scope(ctx).Origin, path, phrases)
				},
				MemoryChanged: func(ctx context.Context) {
					if source, ok := agent.TurnSourceFromContext(ctx); !ok || source.Kind != "agent-message" {
						noteBackgroundChange()
					}
				},
			},
			Identity:            assembly.NativeRuntimeIdentity{UserID: c.Host.AccountID, SessionID: sid, Workspace: workspace, AgentPreset: preset},
			HostOwnsSchedule:    true,
			UserMessageAccepted: messageAccepted,
			TitleGenerator: func(ctx context.Context, route agent.ModelRoute, text string) (string, error) {
				if topic, ok := primaryTopic(topicService, sid); ok {
					return topic.Title, nil
				}
				// The title service only schedules the first human message, never a replay.
				if sim == nil && !unattended {
					filing.enqueue(newChat{id: sid})
				}
				if route.Provider == routeProvider {
					return models.routedTitle(ctx, text)
				}
				return models.generateTitle(ctx, route, text)
			},
			TurnCommitted: func(events []sessionformat.Event) {
				if background := backgroundRef.Load(); personal && background != nil {
					background.observeTurn(events)
					topic, _ := topicService.ChatTopic(sid)
					background.observeLearningTurn(sid, topic, events)
					if !unattended {
						background.checker.observe(sid, events)
					}
				}
				if personal {
					recordTasks(planned, sid, events)
					did.scheduled(context.WithoutCancel(runCtx), sid, events)
					desk.withdrawStopped(sid, events)
					conversations.turnEnded(sid, events)
					announceTurn(runtime, pages, events)
				}
			},
		}
		_, isTopicChat := primaryTopic(topicService, sid)
		_, isAppChat := appChats.of(sid)
		if native.IsMainSession(sid) || !personal || isTopicChat || isAppChat {
			runtime.TitleGenerator = nil
		}
		if personal && !unattended {
			if sim == nil {
				showSigns(runtime, native, models)
			} else {
				showSigns(runtime, native, nil) // A simulation pays for no side calls.
			}
			announceQuestions(runtime, pages)
			reads.follow(runtime)
		}
		if personal {
			runtime.PrepareUserMessage = prepareTopicMessage(topicService, appStore)
			chatTasks := taskDesk{host: cliAgents.Load, chat: sid, workspace: workspace, apps: appChats, approve: desk.Service, routes: conversations.catalog,
				topic: func() string { slug, _ := topicService.ChatTopic(sid); return slug },
				cuts:  func() *sessionformat.ForgottenCuts { return forgotten.Cuts(sid) }, conversation: runtime.DurableSessionEvents,
				files: func(ref agent.NativeFileAttachmentRef) string {
					return files.Path(attachments.FileRef{ID: ref.ID, Name: ref.Name, Bytes: ref.Bytes})
				},
				origin: func() approvals.Origin { return scope(context.Background()).Origin }}
			if unattended {
				chatTasks.conversation = func() ([]sessionformat.Event, error) { return backgroundRef.Load().events() }
				chatTasks.approval = func(context.Context) tasks.Approval { return backgroundRef.Load().asks() }
			} else {
				chatTasks.approval = func(ctx context.Context) tasks.Approval { return taskApproval.ofTurn(runtime.OpenTurnEvents()) }
				taskApproval.follow(runtime)
				// A CLI that runs this chat gets the same chat tools as the native runtime.
				look := themeTool{store: looks, topics: topicService, chat: sid, workspace: workspace, attached: images.LoadReferenceImage}
				conversations.chatTools.Store(sid, func(ctx context.Context, selection agentpreset.Selection) []agent.Tool {
					available := append(pages.Tools(), chatTasks.tools(selection)...)
					available = append(available, selfTools(self, sid, func() tasks.Approval { return taskApproval.ofTurn(runtime.OpenTurnEvents()) }, selection)...)
					available = append(available, learned.tools(sid, selection)...)
					available = append(available, themeTools(look, selection)...)
					return append(available, topicTools(topicService, true, selection, native.PublishHostEvent)...)
				})
				carry := runtime.JobApproval
				runtime.JobApproval = func() json.RawMessage {
					shells.leaves(sid, taskApproval.ofTurn(runtime.OpenTurnEvents()))
					return carry()
				}
			}
			allowed := func(ctx context.Context) (agentpreset.Selection, error) {
				composition := runtime.Identity.AgentPreset
				if unattended {
					composition = proactive.PresetID
				}
				binding, err := presets.Resolve(ctx, composition)
				return binding.Definition().Tools, err
			}
			if sim == nil { // A simulated chat has no shell.
				shells.open(sid, chatTasks, allowed)
			}
			runtime.Factory.LocalToolSource = func(ctx context.Context, id string) ([]agent.Tool, error) {
				available := append(pages.Tools(), heldTools(channelRef.Load(), connectorService, func() connectors.Scope { return scope(ctx) })...)
				composition := runtime.Identity.AgentPreset
				if unattended {
					composition = proactive.PresetID
				}
				binding, err := presets.Resolve(ctx, composition)
				if err != nil {
					return nil, err
				}
				available = append(available, chatTasks.tools(binding.Definition().Tools)...)
				if !unattended {
					available = append(available, selfTools(self, sid, func() tasks.Approval { return taskApproval.ofTurn(runtime.OpenTurnEvents()) }, binding.Definition().Tools)...)
					available = append(available, learned.tools(sid, binding.Definition().Tools)...)
					available = append(available, themeTools(themeTool{store: looks, topics: topicService, chat: sid, workspace: workspace, attached: images.LoadReferenceImage}, binding.Definition().Tools)...)
				}
				available = append(available, topicTools(topicService, !unattended, binding.Definition().Tools, native.PublishHostEvent)...)
				return available, nil
			}
		}
		return runtime, nil
	}
	buildRuntime := func(sid, workspace, preset string) (*hostruntime.NativeRuntime, error) {
		return assembleRuntime(sid, workspace, preset, false)
	}
	background, err := newBackgroundService(root, native, models, atWorkspace, func(sid, workspace, preset string) (*hostruntime.NativeRuntime, error) {
		return assembleRuntime(sid, workspace, preset, true)
	})
	if err != nil {
		return fmt.Errorf("prepare proactive service: %w", err)
	}
	background.reports = connectorService
	background.forgotten = forgotten
	background.planned, background.approvals = planned, taskApproval
	background.topics, background.copies = topicService, connectorService
	background.memory = accountMemory
	background.serveMainTasks()
	if sim.checks() {
		background.checker = &answerChecker{ctx: runCtx, b: background,
			accounts: func(workspace string) []agent.Tool {
				return connectorService.Tools(connectors.Scope{All: true, ReadOnly: true, Unattended: true, Workspace: workspace})
			},
			approval: func(events []sessionformat.Event) json.RawMessage { return carried(taskApproval.ofTurn(events)) }}
		defer func() { cancel(); background.checker.wait() }()
	}
	if sim == nil { // A simulation is about what the owner's own words lead to.
		background.reflection = &reflection{ctx: runCtx, b: background, lessons: learned, skills: &skills.Registry{DSHHome: dshHome, AgentsHome: where.agentsHome}}
		defer func() { cancel(); background.reflection.wait() }()
	}
	backgroundRef.Store(background)
	background.pages = pages
	background.capabilityContext = func() ([]agent.RuntimeContextSection, error) {
		records, err := credentialStore.ListRecords()
		if err != nil {
			return nil, err
		}
		flows := commonAuthorization.List()
		data, _ := json.Marshal(map[string]any{"credentialEntries": records[:min(len(records), 64)], "authorizationMethods": flows[:min(len(flows), 64)], "truncated": len(records) > 64 || len(flows) > 64})
		connections := []agent.RuntimeContextSection{{Name: "proactive:connections", Text: "Known authorization entry points and credential-presence metadata only. These do not prove that an external service is usable; native CLI grants can live outside this store. Actual available tools/skills and their outcomes remain authoritative. No secret values are included: " + string(data)}}
		connections = append(connections, cliAgents.Load().agentSections()...)
		return append(connections, homes.sections(true)...), nil
	}
	unsubscribeCredentials := credentialStore.Subscribe(func(credentials.Update) { noteBackgroundChange() })
	unsubscribeAuthorization := commonAuthorization.Subscribe(func(key, status string) {
		if entry := commonAuthorization.Describe(key); status == "authorized" && entry != nil {
			background.signedIn.add(entry.Label)
		}
		noteBackgroundChange()
	})
	defer unsubscribeCredentials()
	defer unsubscribeAuthorization()
	native.MainReady = background.mainReady
	var applyAccountMu sync.Mutex
	applyAccount := func() {
		applyAccountMu.Lock()
		defer applyAccountMu.Unlock()
		desk.signInsChanged() // A ChatGPT sign-in is in the settings and the credentials.
		modelChanged := models.refresh()
		if err := search.configure(account.ProviderSettings(false).Current(webproviders.Default)); err != nil {
			slog.Warn("apply search settings", "error", err)
		}
		if err := imageGeneration.configure(account.ProviderSettings(true).Current(imageproviders.Default)); err != nil {
			slog.Warn("apply image settings", "error", err)
		}
		d := account.Snapshot()
		background.settings.Store(&backgroundSettings{Enabled: d.Proactive.Enabled, MainSessionID: d.MainSessionID})
		if err := background.mainReady(runCtx, d.MainSessionID); err != nil {
			slog.Warn("apply proactive settings", "error", err)
		}
		if modelChanged {
			native.WakeSessions()
			if hosts := channelRef.Load(); hosts != nil {
				hosts.Wake()
			}
			native.Schedule.NotifyModelChange()
			if err := background.service.ModelChanged(); err != nil {
				slog.Warn("notify model change", "error", err)
			}
		}
	}
	applyAccount()
	unsubscribeAccount := account.Subscribe(applyAccount)
	defer unsubscribeAccount()
	unsubscribeProviderCredentials := credentialStore.Subscribe(func(credentials.Update) {
		applyAccount()
	})
	defer unsubscribeProviderCredentials()
	// Restore an existing main journal before background services start. A new
	// account waits for /host/start so its welcome uses the requested locale.
	if _, e := findHostSession(runCtx, root, account.Snapshot().MainSessionID); e == nil {
		if err := native.EnsureMainSession(runCtx, account.Snapshot().MainSessionID, ""); err != nil {
			return err
		}
	} else if !errors.Is(e, os.ErrNotExist) {
		return e
	}

	backgroundDone := make(chan error, 1)
	go func() { backgroundDone <- background.service.Run(runCtx) }()
	defer func() {
		cancel()
		if err := <-backgroundDone; err != nil {
			slog.Error("proactive service stopped", "error", err)
		}
		if background.live != nil {
			_ = background.live.Close()
		}
	}()
	native.BuildInWorkspace = func(sid string, create schedule.TargetCreate) (*hostruntime.NativeRuntime, error) {
		if internalPreset(create.AgentPreset) {
			return nil, errors.New("internal Agent composition cannot be selected by a public Session")
		}
		workspace := create.CWD
		if workspace == "" {
			workspace = root
		}
		workspace = filepath.Clean(workspace)
		relative, err := filepath.Rel(root, workspace)
		if err != nil || !filepath.IsLocal(relative) {
			return nil, schedule.ErrInvalid
		}
		if err := durablefs.EnsureDirectory(workspace); err != nil {
			return nil, err
		}
		return buildRuntime(sid, workspace, create.AgentPreset)
	}
	native.Build = func(sid string, resume bool) (*hostruntime.NativeRuntime, error) {
		if resume {
			header, err := findHostSession(context.Background(), root, sid)
			if err != nil {
				return nil, err
			}
			if internalPreset(header.AgentPreset) {
				return nil, errors.New("internal Agent composition cannot be selected by a public Session")
			}
			return buildRuntime(sid, header.CWD, header.AgentPreset)
		}
		return native.BuildInWorkspace(sid, schedule.TargetCreate{CWD: defaultSessionWorkspace(root, sid)})
	}
	channelAgents := &channelHosts{engines: map[string]*nativehost.Engine{}, userID: c.Host.AccountID, root: filepath.Join(dshHome, "channels"), workspaceRoot: filepath.Join(root, "workspaces", "channels"), presets: presets, build: buildRuntime, metadata: metadata, files: files, images: images, prepare: models.reserve, removeSettings: models.forget, claim: claims.Acquire}
	channelService, err := channels.Open(runCtx, channels.Options{
		Path: filepath.Join(dshHome, "channels", "channels.sqlite"), Credentials: credentialStore, Attachments: inputattachments.Store{Files: files, Images: images},
		Open: channelAgents.Open, Forget: channelAgents.Forget, ReadFile: readChannelFile,
		NotifyMain: notifyMain(native, func() string { return account.Snapshot().MainSessionID }), Approvals: desk.Service, CheckTopic: checkTopic, Business: business,
		Origin: mainOrigin, Accounts: firm.openable(ruleAccounts(connectorService.List)), Zone: hostLocation,
	})
	if err != nil {
		return fmt.Errorf("open channels: %w", err)
	}
	channelAgents.service, desk.channels = channelService, channelService
	desk.notifyMain = notifyMain(native, func() string { return mainOrigin().Chat })
	kind := account.Snapshot().Kind
	var kindMu sync.Mutex
	defer account.Subscribe(func() {
		kindMu.Lock()
		defer kindMu.Unlock()
		if now := account.Snapshot().Kind; now != kind {
			if err := channelService.KindChanged(); err != nil {
				slog.Error("begin new channel sessions", "error", err)
				return
			}
			kind = now
		}
	})()
	channelAgents.origin = mainOrigin
	ownScope := func(ch channels.Channel, workspace string) connectors.Scope {
		scope := channelScope(ch, workspace)
		if ch.Owner {
			scope.Origin = mainOrigin()
		}
		return scope
	}
	shared := func(ch channels.Channel, workspace string) (connectors.Scope, error) {
		return sharedScope(channelService, ch.ID, workspace, mainOrigin)
	}
	channelAgents.tools = func(ch channels.Channel, workspace string) []agent.Tool {
		if ch.Owner {
			own := func(context.Context) connectors.Scope { return ownScope(ch, workspace) }
			return append(connectorService.Tools(own(context.Background())), companyTool{desk: firm, scope: own, author: "Kami"}, programTool{programs: beside, scope: own})
		}
		scope, err := shared(ch, workspace)
		if err != nil {
			slog.Error("read what a channel may use", "error", err)
			return nil
		}
		return append(connectorService.Tools(scope), firm.toolsFor(scope, func() (connectors.Scope, error) { return shared(ch, workspace) }, workspace)...)
	}
	channelAgents.calendar = func(ch channels.Channel) memory.Calendar { return connectorService.Calendar(channelScope(ch, "")) }
	channelAgents.extensions = func(ch channels.Channel) assembly.NativeExtensionScope {
		if !ch.Owner && channelService.Business() {
			return mcpManager.NewGuardedScope(sharedGuard(func() (connectors.Scope, error) { return shared(ch, "") }, func(scope connectors.Scope) mcpclient.Guard {
				return desk.guard(mcpManager, connectorService, func(context.Context) connectors.Scope { return scope })
			})).OnCalled(did.called(func(context.Context) approvals.Origin {
				scope, _ := shared(ch, "")
				return scope.Origin
			}))
		}
		return mcpManager.NewGuardedScope(desk.guard(mcpManager, connectorService, func(context.Context) connectors.Scope { return ownScope(ch, "") })).
			OnCalled(did.called(func(context.Context) approvals.Origin { return ownScope(ch, "").Origin }))
	}
	channelRef.Store(channelAgents)
	defer func() { _ = channelService.Close(); channelAgents.Close() }()
	if err := planned.CarryOver(runCtx, scheduleStore); err != nil {
		slog.Error("carry the scheduled tasks over to notes", "error", err)
		failure.Report(runCtx, err, "carrying the scheduled tasks over to notes")
	}
	if safe.resting() {
		native.Schedule.Rest(true)
		safe.onEnd(func(context.Context) error { native.Schedule.Rest(false); return nil })
	}
	if err = native.Schedule.Start(runCtx); err != nil {
		return err
	}
	tasksDone := make(chan struct{})
	go func() { defer close(tasksDone); planned.Run(runCtx) }()
	defer func() { cancel(); <-tasksDone }()
	if sim == nil {
		news := selfNews{status: self.keeper.Status, changed: native.PublishHostEvent, log: noted, note: did.note, deliver: native.DeliverOutcome, resting: safe.resting,
			chat: func() string { return mainOrigin().Chat }}
		newsDone := make(chan struct{})
		go func() { defer close(newsDone); news.run(runCtx) }()
		defer func() { cancel(); <-newsDone }()
	}
	reminder := firstReminder{background: background, connections: connectorService.List, channels: channelService.Overview}
	reminderDone := make(chan struct{})
	go func() {
		defer close(reminderDone)
		reminder.run(runCtx)
	}()
	defer func() { cancel(); <-reminderDone }()
	toolSource := &cliToolSource{root: root, channels: channelService, connectors: connectorService,
		apps: appStore, maps: maps, firm: firm, programs: beside, making: pluginMaking, memory: accountMemory, forget: forget.ask, history: history, scheduled: planned, presets: presets,
		plugins: extensions.Tools, mcp: mcpManager, did: did, search: builder.WebSearcher, fetch: builder.WebFetcher,
		background: background.owns, mainOrigin: mainOrigin, approvals: taskApproval, presented: presented,
		chatTurn: func(chat string) uint64 {
			if runtime, open := native.Session(chat); open {
				return runtime.OpenTurn()
			}
			return 0
		}}
	defer toolSource.Close()
	signedIn := make(chan cliagents.SignInAttempt, 8)
	agentEvent := func(name string, data any) {
		if strings.HasPrefix(name, "agent.quota.") || strings.HasPrefix(name, "agent.signin.") || strings.HasPrefix(name, "agent.update.") || strings.HasPrefix(name, "agent.usage.") {
			conversations.recovery.poke()
		}
		if done, ok := data.(cliagents.SignInAttempt); ok && name == "agent.signin.completed" {
			background.signedIn.add(string(done.CLI) + " (coding agent)")
			select {
			case signedIn <- done:
			default: // Nobody signs in to that many at once, and the chats find the account anyway.
			}
		}
		desk.agentEvent(name, data)
	}
	openedAgents, openErr := sim.openAgents(runCtx, root, builder, homes.environment, account, agentEvent, taskChat(native, inputattachments.Store{Files: files, Images: images}), taskHooks{
		Deliver: self.news(appChats.news(deliverTaskNews(native, backgroundRef.Load, besideTask(taskApproval.tasks)), backgroundRef.Load)), Context: appChats.notes(topicNotes(accountMemory)),
		Withdraw: func(task, why string) error { return desk.Withdraw(approvals.Origin{Task: task}, why) },
		Opened:   taskApproval.tasks.Store,
		Shells:   shells, Selection: toolSource.selection, ChatTools: conversations.sessionTools,
		Guide: func() string { return agentGuide(dshHome) },
	}, toolSource.tools)
	if openErr != nil {
		return openErr
	}
	cliAgents.Store(openedAgents)
	did.tasks = func() *tasks.Service {
		if agents := cliAgents.Load(); agents != nil {
			return agents.Tasks
		}
		return nil
	}
	did.chat = func(ctx context.Context, id string) (string, bool) {
		meta, err := sessionmeta.Read(root, id)
		if err != nil || meta.OwnerScope != "personal" || !topicVisible(id) {
			return "", false
		}
		if _, err := findHostSession(ctx, root, id); err != nil {
			return "", false
		}
		return native.ReadTitle(id), true
	}
	var browsersWatched sync.WaitGroup
	if sim == nil {
		browsersWatched.Go(func() { filing.run(runCtx) })
	}
	browsersWatched.Go(func() { did.watch(runCtx, pluginStreams) })
	browsersWatched.Go(func() {
		givenBack(runCtx, pluginStreams, func(ctx context.Context, chat, id, text string) error {
			return native.DeliverTaskOutcome(ctx, chat, "owner", id, text, false)
		})
	})
	defer func() { cancel(); browsersWatched.Wait() }()
	recovery := conversations.recovery
	if openedAgents != nil {
		recovery.status = openedAgents.Manager.Accounts.Status
	}
	recovery.path = filepath.Join(root, ".dsh", "storages", "route-warnings.json")
	recovery.publish = native.PublishHostEvent
	recovery.notice = func(text string) error { return pages.AddNotice(mainOrigin().Chat, text) }
	recovery.fixed = func(chosen cliagents.Account) bool {
		return account.Snapshot().Routes.OnlyOn(string(chosen.CLI), chosen.ID)
	}
	recovery.eligible = conversations.ready
	recovery.wake = func(ctx context.Context, chat string) error {
		id := uuid.NewSHA1(uuid.NameSpaceOID, []byte("route-wake:"+chat+":"+clock.Now().Format(time.RFC3339Nano))).String()
		return native.DeliverTaskOutcome(ctx, chat, "route", id, "A route can work again. Go on with the owner's last request, which no harness could answer before.", false)
	}
	recoveryDone := make(chan struct{})
	go func() { defer close(recoveryDone); recovery.run(runCtx) }()
	defer func() { cancel(); <-recoveryDone }()
	firstDone := make(chan struct{})
	go func() {
		defer close(firstDone)
		conversations.takeFirst(runCtx, signedIn, func() []string { return ownChats(account.Snapshot().MainSessionID, topicService) })
	}()
	defer func() { cancel(); <-firstDone }()
	go func() {
		if err := conversations.questions.Redeliver(runCtx); err != nil && runCtx.Err() == nil {
			slog.Warn("deliver the owner's answers to chats", "error", err) // Tried again at the next start.
		}
	}()
	if openedAgents != nil {
		desk.agents = openedAgents.Manager.Accounts.Status
	}
	defer func() {
		if err := cliAgents.Load().Close(context.Background()); err != nil {
			slog.Error("close CLI agents", "error", err)
		}
	}()
	var agentAccounts *cliagents.Accounts
	if openedAgents != nil {
		agentAccounts = openedAgents.Manager.Accounts
	}
	speechService, speechErr := openSpeech(root, agentAccounts)
	if speechErr == nil {
		defer speechService.Close() // Before the accounts that it borrows.
	}
	base := httpapi.NewNativeHostHTTP(native, httpapi.NativeWorkerHTTPOptions{
		ExtraActivity:    withSpeech(speechService, cliAgents.Load().Activity(channelAgents.Activity)),
		HostFilesRoot:    root,
		Load:             &hostload.Reader{Cgroup: "/sys/fs/cgroup", Proc: "/proc", Data: root, Agents: filepath.Join(root, ".dsh/agents/installs")},
		Topics:           topicService,
		Scheduled:        planned,
		ReadState:        reads,
		AppOfChat:        func(id string) (string, bool) { app, ok := appChats.of(id); return app.ID, ok },
		CanMoveTopicChat: func(ctx context.Context, id string) error { return movableTopicChat(ctx, root, native, id) },
		SessionVisible: func(id string) bool {
			meta, err := sessionmeta.Read(root, id)
			return err == nil && meta.OwnerScope == "personal" && topicVisible(id)
		},
		ReadSchedules: scheduleStore.Load,
		Images:        images, Files: files, ImageInputEnabled: true,
		OwnerTyped: desk.ownerTyped, OwnerOutcome: background.recordOwnerOutcome, OwnerFeedback: background.recordFeedback,
	})
	var draining atomic.Bool
	ready := Ready{RunID: c.Host.RunID, APIVersion: "v1"}
	accountHTTP := &hostAccountHTTP{topics: topicService, apps: appChats, oauth: modelOAuth, modelSurface: modelSurface, store: account, native: native, models: models, conversations: conversations, background: background, base: base}
	accountHTTP.applyProvider = func(image bool) error {
		if image {
			return imageGeneration.configure(account.ProviderSettings(true).Current(imageproviders.Default))
		}
		return search.configure(account.ProviderSettings(false).Current(webproviders.Default))
	}
	accountPlugins := &hostPluginSettings{store: account, runtime: extensions, market: market, safe: safe}
	safe.onEnd(func(ctx context.Context) error { return accountPlugins.restore(ctx) })
	marketDone := make(chan struct{})
	go func() {
		defer close(marketDone)
		market.Run(runCtx, func(err error) { slog.Warn("refresh plugin catalog", "error", err) })
	}()
	defer func() { cancel(); <-marketDone }()
	go func() {
		if !newAccount {
			complete, err := accountPlugins.restoreInstalled(runCtx)
			if err != nil {
				slog.Warn("start installed plugins", "error", err)
			}
			if complete {
				return
			}
		}
		if err := market.Wait(runCtx); err != nil {
			return
		}
		if err := accountPlugins.restore(runCtx, newAccount); err != nil {
			slog.Warn("restore saved plugins", "error", err)
		}
	}()
	var network appNetwork
	if sim == nil { // A simulation runs on the owner's computer, on the home network itself.
		network = containerNetwork(runCtx)
	}
	appFetch := newAppFetch(appStore, account, desk.Service, mainOrigin, network)
	appAsk := newAppAsk(appStore, account, models)
	jobHost := &appJobs{store: appStore, private: dshHome, node: "/usr/local/bin/node", programs: builder,
		chat: func() string { return mainOrigin().Chat }, deliver: native.DeliverOutcome,
		account: account, connectors: connectorService, mcp: mcpManager, did: did,
		known: func(ctx context.Context, chat string) bool {
			if meta, err := sessionmeta.Read(root, chat); err != nil || meta.OwnerScope != "personal" {
				return false
			}
			_, err := findHostSession(ctx, root, chat)
			return err == nil
		}}
	if sim == nil {
		jobHost.tools = (&cliToolCatalog{source: toolSource.tools}).tools
	}
	jobs := jobHost.service(appFetch, appAsk)
	appHTTP := withAppJobs(jobs, withAppAsk(appAsk, withAppFetch(appFetch, appStore.Handler())))
	appMarketHTTP := appMarket.Handler()
	firmHTTP := firm.Shared.Handler()
	boardHTTP := board.NewHandler(board.Handler{Store: pages, Reminder: reminder.due, Image: func(ctx context.Context, id string) ([]byte, error) {
		image, err := images.LoadReferenceImage(ctx, id)
		return image.Data, err
	}, Running: func() bool { return background.service.Status().Phase == "running" }, Refresh: func() error {
		if !background.service.RunNow() {
			return board.ErrDisabled
		}
		return nil
	}})
	documentsHTTP := documents.Handler{Store: made, Connected: connectedDocuments{connectorService}, Place: func(document *documents.Document) {
		meta, err := sessionmeta.Read(root, document.Chat)
		if document.Chat == "" || err != nil || meta.OwnerScope != "personal" || !topicVisible(document.Chat) {
			document.Chat = ""
			return
		}
		if _, err := findHostSession(context.Background(), root, document.Chat); err != nil {
			document.Chat = ""
			return
		}
		document.ChatTitle = native.ReadTitle(document.Chat)
		document.Topic, _ = topicService.ChatTopic(document.Chat)
	}}
	memoryHTTP := learned.routes(background.withFeedback(memoryRoutes(accountMemory)))
	pluginHTTP := extensions.Handler()
	mcpHTTP := mcpManager.Handler()
	channelHTTP, connectorHTTP, programsHTTP := channelService.Handler(), connectorService.Handler(), beside.Handler()
	if err := sim.openInbox(ctx, connectorService); err != nil {
		return fmt.Errorf("open the saved mail and calendar: %w", err)
	}
	go beside.Run(runCtx)
	if err := connectorService.Start(); err != nil {
		return fmt.Errorf("start connectors: %w", err)
	}
	if err := channelService.Start(); err != nil {
		return fmt.Errorf("start channels: %w", err)
	}
	go firm.followPrograms(runCtx)
	appStore.UseApprovals(desk.Service, mainOrigin)
	if err := desk.Start(); err != nil {
		return fmt.Errorf("start approvals: %w", err)
	}
	defer closeDesk() // Before the services that make the changes are closed.
	if sim == nil {   // On the owner's computer there is no sandbox.
		announceApps(appStore, native, jobs.Changed, jobHost.changed)
		go shipApps(runCtx, appStore, connectorService, maps, wakeShipping)
		go firm.start(runCtx)
		changesDone := make(chan struct{})
		go func() { defer close(changesDone); self.run(runCtx) }()
		defer func() { cancel(); <-changesDone }()
		appStore.OnGrantsChanged = jobs.Replan // Not without a running service, which would hold the simulated clock.
		stopJobs, err := jobHost.start(runCtx, jobs)
		if err != nil {
			return fmt.Errorf("start the jobs of apps: %w", err)
		}
		defer stopJobs()
	}
	signInsWatched := make(chan struct{})
	go func() { defer close(signInsWatched); desk.watchSignIns(runCtx) }()
	defer func() { cancel(); <-signInsWatched }()
	deskHTTP, didHTTP, selfHTTP := desk.handler(), did.list().Handler(), self.handler()
	mayHTTP := permissionsDesk{approvals: desk.Service, connections: connectorService.List, servers: mcpManager.ListViews, registered: mcpManager.RegisteredBy,
		apps: appStore, market: func(ctx context.Context, app string) (bool, error) { return marketApp(ctx, appStore, account, app) }, rules: channelService.Rules, taskTitles: desk.taskTitles}.handler()
	agentsHTTP := agentRoutes(root, cliAgents.Load(), shells, native, func() string { return mainOrigin().Chat }, conversations.routesHTTP(native))
	speechRoutes := speechHTTP(speechService, speechErr)
	mux := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, speech.Path+"/") {
			speechRoutes.ServeHTTP(w, r)
			return
		}
		switch r.URL.Path {
		case "/v1/host/plugins/prepare":
			if r.Method != http.MethodPost {
				w.WriteHeader(405)
				return
			}
			if err := accountPlugins.restore(r.Context()); err != nil {
				slog.Warn("prepare plugins", "error", accountPlugins.runtime.RedactError(err))
				settingsError(w, 422, "plugin_operation_failed")
				return
			}
			settingsJSON(w, 200, accountPlugins.pluginView(r.Context(), account.Snapshot().Plugins))
		case "/v1/host/plugins/runtime/restart":
			accountPlugins.restartPluginsHTTP(w, r)
		case "/readyz":
			if draining.Load() {
				http.Error(w, "draining", 503)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(ready)
		case "/v1/capabilities":
			_ = json.NewEncoder(w).Encode(map[string]any{"model": models.defaultModel(), "protocol": models.defaultProtocol(), "protocols": []string{modelsettings.Responses, modelsettings.AnthropicMessages}, "search": search.configured(), "apiVersion": "v1"})
		case "/internal/host/shutdown":
			if r.Method != http.MethodPost {
				http.Error(w, "method not allowed", 405)
				return
			}
			draining.Store(true)
			w.WriteHeader(202)
			cancel()
		default:
			if r.URL.Path == channels.Path || strings.HasPrefix(r.URL.Path, channels.Path+"/") {
				channelHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == httpapi.AgentsPath || strings.HasPrefix(r.URL.Path, httpapi.AgentsPath+"/") {
				agentsHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == waitingPath || strings.HasPrefix(r.URL.Path, approvals.Path+"/") {
				deskHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == selfPath || strings.HasPrefix(r.URL.Path, selfPath+"/") {
				selfHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == activity.Path || strings.HasPrefix(r.URL.Path, activity.Path+"/") {
				didHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == permissionsPath {
				mayHTTP.ServeHTTP(w, r)
				return
			}
			if public := r.Header.Get(plugin.AuthorizationCallbackHeader); public != "" {
				connectorService.SetPublic(public)
				beside.SetOrigin(public)
			}
			if r.URL.Path == programs.Path || strings.HasPrefix(r.URL.Path, programs.Path+"/") {
				programsHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == connectors.Path || strings.HasPrefix(r.URL.Path, connectors.Path+"/") {
				connectorHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == appmarket.Path || strings.HasPrefix(r.URL.Path, appmarket.Path+"/") {
				appMarketHTTP.ServeHTTP(w, r)
				return
			}
			if firm.serves(r) {
				firmHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == board.Path || strings.HasPrefix(r.URL.Path, board.Path+"/") {
				boardHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == documents.Path || strings.HasPrefix(r.URL.Path, documents.Path+"/") {
				documentsHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == themes.Path || strings.HasPrefix(r.URL.Path, themes.Path+"/") {
				looks.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == memoryPath || strings.HasPrefix(r.URL.Path, memoryPath+"/") {
				memoryHTTP.ServeHTTP(w, r)
				return
			}
			if accountPlugins.servePluginAsset(w, r) {
				return
			}
			if r.URL.Path == "/v1/apps" || strings.HasPrefix(r.URL.Path, "/v1/apps/") {
				appHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == mcpconfig.InternalPath || strings.HasPrefix(r.URL.Path, mcpconfig.InternalPath+"/") {
				mcpHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == plugin.InternalPath || strings.HasPrefix(r.URL.Path, plugin.InternalPath+"/") {
				pluginHTTP.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == plugin.SettingsPath || strings.HasPrefix(r.URL.Path, plugin.SettingsPath+"/") {
				accountPlugins.pluginsHTTP(w, r)
				return
			}
			accountHTTP.ServeHTTP(w, r)
		}
	})
	handler := sim.serve(mux, driven{root: root, native: native, models: models, account: account, background: background, connectors: connectorService, channels: channelService, engines: channelAgents, atWorkspace: atWorkspace})
	server := &http.Server{Handler: httpapi.Authenticate(c.Auth.HostToken, zone.watch(mcpManager.ControllerOAuth(handler))), BaseContext: func(net.Listener) context.Context { return runCtx }, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	listener, err := net.Listen("tcp", where.listen)
	if err != nil {
		native.Schedule.Close()
		return err
	}
	serveErr := make(chan error, 1)
	go func() { serveErr <- server.Serve(listener) }()
	fmt.Printf("Host ready: %s (run=%s)\n", listener.Addr(), ready.RunID)
	var runErr error
	select {
	case <-runCtx.Done():
	case runErr = <-serveErr:
	}
	draining.Store(true)
	cancel()
	shutdown, done := context.WithTimeout(context.Background(), 15*time.Second)
	defer done()
	cliErr := cliAgents.Load().Close(shutdown)
	if e := server.Shutdown(shutdown); e != nil {
		_ = server.Close()
		runErr = errors.Join(runErr, e)
	}
	if errors.Is(runErr, http.ErrServerClosed) {
		runErr = nil
	}
	return errors.Join(runErr, cliErr, native.Close(shutdown))
}

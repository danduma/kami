package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"

	"github.com/google/uuid"
	"kami/internal/hostruntime"
	"kami/internal/topics"
)

func topicError(w http.ResponseWriter, err error) {
	if errors.Is(err, os.ErrNotExist) {
		writeSessionJSON(w, 404, map[string]string{"error": "topic_or_chat_not_found"})
		return
	}
	writeSessionJSON(w, 503, map[string]string{"error": "topics_unavailable"})
}

func topicInput(w http.ResponseWriter, r *http.Request, value any) bool {
	return topicInputUpTo(w, r, value, 4096)
}

func topicInputUpTo(w http.ResponseWriter, r *http.Request, value any, size int64) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, size))
	if decoder.Decode(value) != nil || decoder.Decode(new(any)) != io.EOF {
		writeSessionJSON(w, 400, map[string]string{"error": "invalid_topic_request"})
		return false
	}
	return true
}

func primarySessionTopic(service *topics.Service, id string) (topics.Topic, bool) {
	if service == nil {
		return topics.Topic{}, false
	}
	slug, err := service.ChatTopic(id)
	if err != nil || slug == "" {
		return topics.Topic{}, false
	}
	topic, err := service.Get(slug)
	return topic, err == nil && topic.SessionID == id
}

// appChat tells whether a chat is an App's own. It lasts as long as the App, with the App's
// title and topic.
func (o NativeWorkerHTTPOptions) appChat(id string) (app string, ok bool) {
	if o.AppOfChat == nil {
		return "", false
	}
	return o.AppOfChat(id)
}

func serveTopics(w http.ResponseWriter, r *http.Request, host *hostruntime.NativeHost, options NativeWorkerHTTPOptions) {
	service := options.Topics
	if service == nil {
		writeSessionJSON(w, 503, map[string]string{"error": "topics_unavailable"})
		return
	}
	if r.URL.Path == "/v1/topics" && r.Method == http.MethodGet {
		if options.Duties == nil {
			writeSessionJSON(w, 503, map[string]string{"error": "topics_unavailable"})
			return
		}
		rows, err := options.Duties.Topics(r.URL.Query().Get("archived") == "true")
		if err != nil {
			topicError(w, err)
			return
		}
		order, err := service.Order()
		if err != nil {
			topicError(w, err)
			return
		}
		writeSessionJSON(w, 200, map[string]any{"topics": listedTopics(r.Context(), options, rows), "order": order})
		return
	}
	if r.URL.Path == "/v1/topics" && r.Method == http.MethodPut {
		arrangeTopics(w, r, host, service)
		return
	}
	if r.URL.Path == "/v1/topics" && r.Method == http.MethodPost {
		var input struct {
			Title     string `json:"title"`
			SessionID string `json:"sessionId"`
		}
		if !topicInput(w, r, &input) {
			return
		}
		if strings.TrimSpace(input.Title) == "" {
			writeSessionJSON(w, 400, map[string]string{"error": "topic_title_required"})
			return
		}
		var topic topics.Topic
		var err error
		if input.SessionID != "" {
			if uuid.Validate(input.SessionID) != nil {
				writeSessionJSON(w, 400, map[string]string{"error": "invalid_session_id"})
				return
			}
			if !canMoveTopicChat(w, r, host, options, input.SessionID) {
				return
			}
			topic, err = service.FromChat(r.Context(), input.Title, input.SessionID)
		} else {
			topic, err = service.Create(r.Context(), input.Title)
		}
		if err != nil {
			topicError(w, err)
			return
		}
		host.PublishHostEvent("topics.changed", topic)
		writeSessionJSON(w, 201, topic)
		return
	}
	slug, ok := strings.CutPrefix(r.URL.Path, "/v1/topics/")
	if topic, duty, isDuty := strings.Cut(slug, "/duties/"); isDuty {
		if topic == "" || duty == "" || strings.Contains(topic+duty, "/") {
			http.NotFound(w, r)
			return
		}
		serveTopicDuty(w, r, options.Duties, topic, duty)
		return
	}
	if !ok || slug == "" || strings.Contains(slug, "/") {
		http.NotFound(w, r)
		return
	}
	topic, err := service.Get(slug)
	if err != nil {
		topicError(w, err)
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeSessionJSON(w, 200, topic)
	case http.MethodPatch:
		var input struct {
			Title    *string `json:"title"`
			Archived *bool   `json:"archived"`
		}
		if !topicInput(w, r, &input) {
			return
		}
		if input.Title == nil && input.Archived == nil || input.Title != nil && strings.TrimSpace(*input.Title) == "" {
			writeSessionJSON(w, 400, map[string]string{"error": "invalid_topic_request"})
			return
		}
		if input.Title != nil {
			topic, err = service.Rename(r.Context(), slug, *input.Title)
		}
		if err == nil && input.Archived != nil {
			topic, err = service.Archive(r.Context(), slug, *input.Archived)
		}
		if err != nil {
			topicError(w, err)
			return
		}
		host.PublishHostEvent("topics.changed", topic)
		writeSessionJSON(w, 200, topic)
	case http.MethodDelete:
		// The notes and chats stay; PATCH with archived false brings them back.
		if topic, err = service.Archive(r.Context(), slug, true); err != nil {
			topicError(w, err)
			return
		}
		host.PublishHostEvent("topics.changed", topic)
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

// arrangeTopics keeps the order that the owner gave the topics, or the chats of one
// topic. With an empty topic these are the side chats.
func arrangeTopics(w http.ResponseWriter, r *http.Request, host *hostruntime.NativeHost, service *topics.Service) {
	var input struct {
		Topics []string `json:"topics"`
		Topic  string   `json:"topic"`
		Chats  []string `json:"chats"`
	}
	// Every chat of the list is named.
	if !topicInputUpTo(w, r, &input, 1<<20) {
		return
	}
	if (input.Topics == nil) == (input.Chats == nil) {
		writeSessionJSON(w, 400, map[string]string{"error": "invalid_topic_request"})
		return
	}
	var err error
	if input.Topics != nil {
		err = service.ArrangeTopics(input.Topics)
	} else {
		err = service.ArrangeChats(input.Topic, input.Chats)
	}
	if err != nil {
		topicError(w, err)
		return
	}
	order, err := service.Order()
	if err != nil {
		topicError(w, err)
		return
	}
	host.PublishHostEvent("topics.changed", map[string]any{"order": order})
	writeSessionJSON(w, 200, map[string]any{"order": order})
}

// serveTopicDuty changes the note of a duty. Duties tells the clients about it.
func serveTopicDuty(w http.ResponseWriter, r *http.Request, duties *topics.Duties, slug, name string) {
	if duties == nil {
		writeSessionJSON(w, 503, map[string]string{"error": "topics_unavailable"})
		return
	}
	var result topics.Duty
	var err error
	switch r.Method {
	case http.MethodPatch:
		var input struct {
			Paused *bool `json:"paused"`
		}
		if !topicInput(w, r, &input) {
			return
		}
		if input.Paused == nil {
			writeSessionJSON(w, 400, map[string]string{"error": "invalid_topic_request"})
			return
		}
		result, err = duties.Pause(r.Context(), slug, name, *input.Paused)
	case http.MethodDelete:
		err = duties.Remove(r.Context(), slug, name)
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	switch {
	case errors.Is(err, os.ErrNotExist):
		writeSessionJSON(w, 404, map[string]string{"error": "duty_not_found"})
	case err != nil:
		topicError(w, err)
	case r.Method == http.MethodDelete:
		w.WriteHeader(http.StatusNoContent)
	default:
		writeSessionJSON(w, 200, result)
	}
}

func canMoveTopicChat(w http.ResponseWriter, r *http.Request, host *hostruntime.NativeHost, options NativeWorkerHTTPOptions, id string) bool {
	if host.IsMainSession(id) {
		writeSessionJSON(w, 409, map[string]string{"error": "main_session_topic_fixed"})
		return false
	}
	if _, fixed := options.appChat(id); fixed {
		writeSessionJSON(w, 409, map[string]string{"error": "app_chat_fixed"})
		return false
	}
	if options.CanMoveTopicChat == nil {
		writeSessionJSON(w, 503, map[string]string{"error": "topics_unavailable"})
		return false
	}
	if err := options.CanMoveTopicChat(r.Context(), id); err != nil {
		topicError(w, err)
		return false
	}
	if _, fixed := primarySessionTopic(options.Topics, id); fixed {
		writeSessionJSON(w, 409, map[string]string{"error": "topic_chat_fixed"})
		return false
	}
	return true
}

func moveSessionTopic(w http.ResponseWriter, r *http.Request, host *hostruntime.NativeHost, options NativeWorkerHTTPOptions, id string) {
	if options.Topics == nil {
		writeSessionJSON(w, 503, map[string]string{"error": "topics_unavailable"})
		return
	}
	if !canMoveTopicChat(w, r, host, options, id) {
		return
	}
	var input struct {
		Topic *string `json:"topic"`
	}
	if !topicInput(w, r, &input) {
		return
	}
	if input.Topic == nil {
		writeSessionJSON(w, 400, map[string]string{"error": "topic_required"})
		return
	}
	if err := options.Topics.MoveChat(r.Context(), id, *input.Topic); err != nil {
		topicError(w, err)
		return
	}
	host.PublishSessionEvent(id, "sessions.changed", map[string]string{"sessionId": id, "topic": *input.Topic})
	writeSessionJSON(w, 200, map[string]string{"sessionId": id, "topic": *input.Topic})
}

func topicDestination(w http.ResponseWriter, options NativeWorkerHTTPOptions, slug string) bool {
	if slug == "" {
		return true
	}
	if options.Topics == nil {
		writeSessionJSON(w, 503, map[string]string{"error": "topics_unavailable"})
		return false
	}
	topic, err := options.Topics.Get(slug)
	if err != nil {
		topicError(w, err)
		return false
	}
	if topic.Archived {
		writeSessionJSON(w, 409, map[string]string{"error": "topic_archived"})
		return false
	}
	return true
}

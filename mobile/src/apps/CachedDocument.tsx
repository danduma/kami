import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import type { AppStart } from '../../../build/apps/sdk/shell'
import { changeText } from '../../../frontend/src/apps/changeText'
import { useAppCache, useCachedApp } from '../../../frontend/src/apps/cacheContext'
import type { AppShell } from '../../../frontend/src/apps/shell'
import { AppDocument } from '../AppDocument'
import { useLocale } from '../locale'
import { Button, Hint } from '../ui'
import type { MobileAppCache } from './cache'
import { appBuildText } from './strings'

const note = { paddingHorizontal: 20, paddingTop: 16 }

/** The build of an app on this phone. */
export function useLocalBuild(id: string) {
  const cache = useAppCache() as MobileAppCache
  const subscribe = useCallback((fn: () => void) => cache.builds.subscribe(id, fn), [cache, id])
  return useSyncExternalStore(subscribe, () => cache.builds.get(id))
}

/** An app from its build on this phone, which is downloaded first where it is missing. */
export function CachedDocument({ id, title, held, paused, shell, place = 'page', height, input, fresh, onStopped }: {
  id: string; title: string; paused: boolean; shell: AppShell
  /** It keeps its build. Without this it takes the newest at once. */
  held: boolean
  place?: AppStart['place']; height?: number; input?: unknown; fresh?: boolean; onStopped?: (reason?: string) => void
}) {
  const cache = useAppCache() as MobileAppCache, inChat = place === 'chat'
  const entry = useCachedApp(id), local = useLocalBuild(id), { t, language } = useLocale()
  useEffect(() => {
    // A page that is open but out of sight waits until it is looked at. A widget is in sight.
    if (held || inChat) void cache.visit(id).catch(() => {})
    if (!held) return
    const releases = [cache.hold(id), cache.builds.hold(id)]
    return () => releases.forEach(release => release())
  }, [cache, id, held, inChat])
  const request = useMemo(() => cache.pageRequest(id), [cache, id, local.build])
  const failed = entry.error || local.error
  return <View style={!inChat && { flex: 1 }}>
    {local.progress && <View style={!inChat && note}><Hint>{appBuildText(language, 'downloading') + ' ' + Math.min(100, Math.round(local.progress.loaded * 100 / Math.max(1, local.progress.total))) + '%'}</Hint></View>}
    {local.ready && !inChat && <Button label={changeText(language, 'ready')} onPress={() => void cache.builds.activate(id).catch(() => {})} />}
    {local.folder && entry.view?.html ? <AppDocument key={id + ':' + local.build} id={id} title={title} build={local.build} folder={local.folder} paused={paused} html={entry.view.html} request={request} look={entry.view.presentation} shell={shell} place={place} height={height} input={input} fresh={fresh} onStopped={onStopped} />
      : !local.progress && <View style={inChat ? { minHeight: height } : note}><Hint error={failed}>{t(failed ? 'Could not open app.' : 'Loading…')}</Hint>{failed && <Button label={t('Retry')} onPress={() => void cache.visit(id).catch(() => {})} />}</View>}
  </View>
}

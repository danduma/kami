import { useEffect, useSyncExternalStore } from 'react'
import { Alert, AppState } from 'react-native'
import { selfText } from '../../../frontend/src/self/words'
import { useLocale } from '../locale'
import { pagesStarted, phonePages } from './phonePages'

/** Follows the pages of the server in use, and asks once for each server that has changed ones. */
export function useFollowedPages(server: string) {
  const { language } = useLocale(), shown = useSyncExternalStore(phonePages.subscribe, phonePages.get)
  useEffect(() => { void phonePages.follow(server) }, [server])
  useEffect(() => {
    const healthy = setTimeout(pagesStarted, 5000)
    const seen = AppState.addEventListener('change', state => {
      if (state === 'active') void phonePages.check()
      else pagesStarted() // The owner left it, so it had not crashed.
    })
    return () => { clearTimeout(healthy); seen.remove() }
  }, [])
  useEffect(() => {
    if (shown !== 'waiting' && shown !== 'missing') return
    const again = setInterval(() => void phonePages.check(), 4000)
    return () => clearInterval(again)
  }, [shown])
  useEffect(() => {
    if (shown !== 'asked') return
    Alert.alert(selfText(language, 'phoneAsk'), selfText(language, 'phoneAskWhy', server), [
      { text: selfText(language, 'phoneNo'), style: 'cancel', onPress: () => void phonePages.choose(false) },
      { text: selfText(language, 'phoneYes'), onPress: () => void phonePages.choose(true) },
    ])
  }, [shown, server, language])
}

/** Looks again when Kami runs another version, so a change shows here right after it was installed. */
export function useLookAgain(version: string | undefined) {
  useEffect(() => { if (version) void phonePages.check() }, [version])
}

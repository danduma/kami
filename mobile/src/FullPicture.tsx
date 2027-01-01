import { useState } from 'react'
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native'
import { smallPicture } from '../../frontend/src/chat/pictures'
import type { RemoteFile } from './library'
import { useLocale } from './locale'
import { Button, Hint } from './ui'

type Size = { width: number; height: number }
/** A picture that fills its place. The copy from the chat stands there until the sharper one has come, and something always shows that it is on its way. */
export function FullPicture({ file, onSize, onFailed }: { file: RemoteFile; onSize?: (size: Size) => void; onFailed?: (failed: boolean) => void }) {
  const { t } = useLocale()
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading'), [attempt, setAttempt] = useState(0)
  const own = file.uri.startsWith('file:'), source = (side: 640 | 1600) => ({ uri: own ? file.uri : smallPicture(file.uri, side), headers: file.headers })
  const sized = ({ nativeEvent: { source: { width, height } } }: { nativeEvent: { source: Size } }) => { if (width && height) onSize?.({ width, height }) }
  return <View style={styles.fill}>
    {!own && state !== 'shown' && <Image key={'small/' + attempt} source={source(640)} resizeMode="contain" style={StyleSheet.absoluteFill} onLoad={sized} />}
    {state !== 'failed' && <Image key={attempt} accessibilityLabel={file.name} source={source(1600)} resizeMode="contain" fadeDuration={0} style={StyleSheet.absoluteFill}
      onLoad={event => { sized(event); setState('shown') }} onError={() => { setState('failed'); onFailed?.(true) }} />}
    {/* Seen on any picture, and on the black ground before there is one. */}
    {state === 'loading' && <View style={styles.loading}><ActivityIndicator accessibilityLabel={t('正在加载图片')} size="large" color="white" /></View>}
    {state === 'failed' && <View style={styles.failed}><Hint error>{t('无法显示图片。')}</Hint><Button soft label={t('Retry')} onPress={() => { setState('loading'); setAttempt(value => value + 1); onFailed?.(false) }} /></View>}
  </View>
}
const styles = StyleSheet.create({
  fill: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  loading: { padding: 12, borderRadius: 32, backgroundColor: 'rgba(60,60,64,.72)' },
  failed: { gap: 12, padding: 18, borderRadius: 18, backgroundColor: '#fff' },
})

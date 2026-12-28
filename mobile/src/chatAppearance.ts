import type { ViewStyle } from 'react-native'

export const chatCardSurface: ViewStyle = {
  borderRadius: 20,
  backgroundColor: '#e9ebeb',
  overflow: 'hidden',
}

/** The distance below each thing in the chat. It belongs to them, so that it opens and closes with them. */
export const chatGap = 20

export const chatThreadStyle: ViewStyle = {
  flexGrow: 1,
  paddingHorizontal: 18,
  paddingVertical: 15,
  width: '100%',
  maxWidth: 760,
  alignSelf: 'center',
}

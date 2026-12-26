import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Easing, Keyboard, PanResponder, TextInput, type GestureResponderEvent } from 'react-native'
import { beginDrawerGesture, captureDrawerGesture, keepContentGesture, type DrawerReach } from './workspaceDrawerGesture'

export function useWorkspaceDrawer(width: number, enabled: boolean, reduced: boolean, reach: DrawerReach) {
  const [visible, setVisible] = useState(false), [isOpen, setOpen] = useState(false)
  const motion = useRef(new Animated.Value(0)).current
  const config = useRef({ width, enabled, reduced, reach })
  config.current = { width, enabled, reduced, reach }
  const position = useRef(0), target = useRef(false)
  const drag = useRef({ start: 0, dx: 0, wasOpen: false, active: false })
  const intent = useRef(beginDrawerGesture(0, 0, false, 0, 'nowhere'))
  useEffect(() => {
    const listener = motion.addListener(({ value }) => { position.current = value })
    return () => { motion.removeListener(listener); motion.stopAnimation() }
  }, [motion])

  const settle = useCallback((open: boolean) => {
    target.current = open
    setOpen(open)
    if (open) setVisible(true)
    const destination = open ? 1 : 0
    Animated.timing(motion, {
      toValue: destination,
      duration: config.current.reduced ? 0 : Math.max(70, (open ? 240 : 190) * Math.abs(destination - position.current)),
      easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }).start(({ finished }) => { if (finished && !open) setVisible(false) })
  }, [motion])
  const open = useCallback(() => { Keyboard.dismiss(); settle(true) }, [settle])
  const close = useCallback((after?: () => void) => {
    after?.()
    settle(false)
  }, [settle])

  /** For content with sideways gestures of its own, as its onTouchStart: that comes after the capture below. */
  const keepSwipe = useCallback((event: GestureResponderEvent) => keepContentGesture(intent.current, event.nativeEvent.pageX), [])

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: event => {
      intent.current = beginDrawerGesture(event.nativeEvent.pageX, position.current * config.current.width,
        config.current.enabled, event.nativeEvent.touches.length, config.current.reach)
      // A drag in the field being written in moves the cursor or selects text.
      const field = TextInput.State.currentlyFocusedInput()
      if (field && (event.target as unknown) === field) keepContentGesture(intent.current, event.nativeEvent.pageX)
      return false
    },
    onMoveShouldSetPanResponderCapture: (_event, gesture) => {
      if (!config.current.enabled) return false
      return captureDrawerGesture(intent.current, gesture)
    },
    onPanResponderGrant: () => {
      Keyboard.dismiss()
      drag.current = { start: position.current, dx: 0, wasOpen: target.current, active: true }
      motion.stopAnimation(value => {
        if (!drag.current.active) return
        drag.current.start = value
        const next = Math.max(0, Math.min(1, value + drag.current.dx / config.current.width))
        position.current = next
        motion.setValue(next)
      })
      setVisible(true); setOpen(true)
    },
    onPanResponderMove: (_event, gesture) => {
      drag.current.dx = gesture.dx
      const next = Math.max(0, Math.min(1, drag.current.start + gesture.dx / config.current.width))
      position.current = next
      motion.setValue(next)
    },
    onPanResponderRelease: (_event, gesture) => {
      drag.current.active = false
      const fast = Math.abs(gesture.dx) > 20 && Math.abs(gesture.vx) > .45
      settle(fast ? gesture.vx > 0 : position.current > .5)
    },
    onPanResponderTerminate: () => { drag.current.active = false; settle(drag.current.wasOpen) },
    onPanResponderTerminationRequest: () => false,
  }), [motion, settle])

  return { visible, isOpen, motion, open, close, keepSwipe, panHandlers: pan.panHandlers }
}

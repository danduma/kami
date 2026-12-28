import { useEffect, useRef } from 'react'
import { Animated, Easing } from 'react-native'
import { AppWindow, Bot, CalendarDays, CircleHelp, Clock, CloudSun, Compass, FileText, FlaskConical, Globe, Image as Picture, LoaderCircle, Mail, MapPin, MousePointerClick, PencilLine, Plug, Star, Wrench, type LucideIcon } from 'lucide-react-native'
import type { ActivityIcon } from '../../../frontend/src/agents/activity'
import { muted, useReducedMotion } from '../ui'

export const activityIcons: Record<ActivityIcon, LucideIcon> = { agents: Bot, app: AppWindow, browser: MousePointerClick, calendar: CalendarDays, edit: PencilLine, files: FileText, image: Picture, mail: Mail, map: MapPin, place: Compass, question: CircleHelp, reviews: Star, service: Plug, test: FlaskConical, thinking: Bot, time: Clock, tools: Wrench, weather: CloudSun, web: Globe }

/** Something is going on. It takes the place of an icon of 15. */
export function Turning() {
  const turn = useRef(new Animated.Value(0)).current, reduced = useReducedMotion()
  useEffect(() => {
    if (reduced) return
    const round = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }))
    round.start(); return () => round.stop()
  }, [turn, reduced])
  return <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}><LoaderCircle size={15} color={muted} /></Animated.View>
}

import { AppWindow, Bot, CalendarDays, CircleHelp, Clock, CloudSun, Compass, FileText, FlaskConical, Globe, Image as Picture, Mail, MapPin, MousePointerClick, PencilLine, Plug, Star, Wrench, type LucideIcon } from 'lucide-react'
import type { ActivityIcon } from './activity'

export const activityIcons: Record<ActivityIcon, LucideIcon> = { agents: Bot, app: AppWindow, browser: MousePointerClick, calendar: CalendarDays, edit: PencilLine, files: FileText, image: Picture, mail: Mail, map: MapPin, place: Compass, question: CircleHelp, reviews: Star, service: Plug, test: FlaskConical, thinking: Bot, time: Clock, tools: Wrench, weather: CloudSun, web: Globe }

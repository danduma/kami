import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { useAppCache } from '../../../frontend/src/apps/cacheContext'
import { appJobs, jobsCopy, jobSummary, type AppJob } from '../../../frontend/src/apps/jobs'
import { CalendarClock } from 'lucide-react-native'
import { useLocale } from '../locale'
import { MenuRow } from './AppHistory'
import { Hint, s } from '../ui'

export function JobRuns({ id }: { id: string }) {
  const cache = useAppCache(), { language } = useLocale(), copy = jobsCopy(language)
  const [open, setOpen] = useState(false), [jobs, setJobs] = useState<AppJob[]>(), [error, setError] = useState(false)
  useEffect(() => {
    if (!open) return
    let live = true
    setJobs(undefined); setError(false)
    void appJobs(cache.request, id).then(value => { if (live) setJobs(value) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [open, cache, id])
  return <View>
    <MenuRow label={copy.title} icon={CalendarClock} expanded={open} onPress={() => setOpen(value => !value)} />
    {open && <View style={{ paddingHorizontal: 14, paddingBottom: 14, gap: 12 }}>
      {jobs?.map(job => {
        const shown = jobSummary(job, language)
        return <View key={job.name}>
          <Text style={[s.body, { fontWeight: '500' }]}>{job.name}</Text>
          {shown.times.map(line => <Hint key={line}>{line}</Hint>)}
          <Hint error>{shown.error}</Hint>
        </View>
      })}
      {jobs?.length === 0 && <Hint>{copy.none}</Hint>}
      {error && <Hint error>{copy.failed}</Hint>}
    </View>}
  </View>
}

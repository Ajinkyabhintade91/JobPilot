import { TagsInput } from '@mantine/core'
import type { Job } from '../lib/types'
import { useUpdateJob } from '../hooks/useJobs'
import { stopRowClick } from './stopRowClick'

export function TagEditor({ job, width = 220 }: { job: Job; width?: number | string }) {
  const update = useUpdateJob()
  return (
    <div onClick={stopRowClick} style={{ width }}>
      <TagsInput
        size="xs"
        value={job.tags ?? []}
        onChange={(tags) => update.mutate({ id: job.id, tags })}
        placeholder="+tag"
        w="100%"
        comboboxProps={{ withinPortal: true }}
        aria-label={`Tags for ${job.title ?? 'job'}`}
      />
    </div>
  )
}

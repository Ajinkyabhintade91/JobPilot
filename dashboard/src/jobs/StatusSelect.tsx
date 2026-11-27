import { Select } from '@mantine/core'
import { JOB_STATUSES, type Job, type JobStatus } from '../lib/types'
import { useUpdateJob } from '../hooks/useJobs'
import { stopRowClick } from './stopRowClick'

export function StatusSelect({ job }: { job: Job }) {
  const update = useUpdateJob()
  return (
    // the dropdown renders in a portal, but React still bubbles its clicks up
    // the component tree — to the table row, which then opened the drawer
    <div onClick={stopRowClick}>
      <Select
        size="xs"
        value={job.status}
        data={JOB_STATUSES as unknown as string[]}
        onChange={(v) => v && update.mutate({ id: job.id, status: v as JobStatus })}
        allowDeselect={false}
        w={150}
        comboboxProps={{ withinPortal: true }}
        aria-label={`Status for ${job.title ?? 'job'}`}
      />
    </div>
  )
}

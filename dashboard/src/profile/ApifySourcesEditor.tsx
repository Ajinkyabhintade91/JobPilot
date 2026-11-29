import {
  Button, Group, JsonInput, NumberInput, Select, Stack, Switch, Text, TextInput,
} from '@mantine/core'
import type { ApifySource } from '../lib/types'
import { APIFY_PRESETS as PRESETS, toApifyForm, type ApifySourceForm } from './apifyForm'

const LABELS = [
  { value: 'indeed', label: 'Indeed' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'glassdoor', label: 'Glassdoor' },
  { value: 'apify', label: 'Other (apify)' },
]

export function ApifySourcesEditor({ sources, onChange }: {
  sources: ApifySourceForm[]
  onChange: (s: ApifySourceForm[]) => void
}) {
  const update = (i: number, patch: Partial<ApifySourceForm>) =>
    onChange(sources.map((s, idx) => (idx === i ? { ...s, ...patch } : s)))
  const has = (actor: string) => sources.some((s) => s.actor === actor)

  return (
    <Stack gap="xs">
      <div>
        <Text size="sm" fw={500}>Apify sources</Text>
        <Text size="xs" c="dimmed">
          Each enabled source runs once per search query every night, capped by its max results
          and max cost. Needs APIFY_TOKEN on the server. Public job search only — never give an
          actor your LinkedIn login or cookies.
        </Text>
      </div>
      {sources.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No Apify sources yet. Add a ready-made one below — the recommended start is Indeed.
        </Text>
      )}
      {sources.map((s, i) => (
        <Stack
          key={i}
          gap="xs"
          p="sm"
          style={{ border: '1px solid var(--jp-hairline)', borderRadius: 8 }}
        >
          <Group gap="xs" wrap="wrap" align="flex-end">
            <Switch
              label="On"
              checked={s.enabled}
              onChange={(e) => update(i, { enabled: e.currentTarget.checked })}
            />
            <TextInput
              label="Name"
              value={s.name}
              onChange={(e) => update(i, { name: e.currentTarget.value })}
              style={{ flex: 1, minWidth: 160 }}
            />
            <TextInput
              label="Actor ID"
              placeholder="username~actor-name"
              value={s.actor}
              onChange={(e) => update(i, { actor: e.currentTarget.value.trim() })}
              style={{ flex: 1.3, minWidth: 200 }}
            />
            <Select
              label="Counts as"
              data={LABELS}
              value={s.label}
              allowDeselect={false}
              onChange={(v) => v && update(i, { label: v as ApifySource['label'] })}
              w={150}
            />
          </Group>
          <Group gap="xs" wrap="wrap" align="flex-end">
            <NumberInput
              label="Max results per run"
              min={1}
              max={500}
              value={s.max_items}
              onChange={(v) => update(i, { max_items: typeof v === 'number' ? v : 50 })}
              w={170}
            />
            <NumberInput
              label="Max cost per run (USD)"
              min={0.01}
              max={5}
              step={0.05}
              decimalScale={2}
              value={s.max_charge_usd}
              onChange={(v) => update(i, { max_charge_usd: typeof v === 'number' ? v : 0.1 })}
              w={190}
            />
            <div style={{ flex: 1 }} />
            <Button
              size="compact-sm"
              variant="subtle"
              color="gray"
              aria-label={`Remove source ${s.name || i + 1}`}
              onClick={() => onChange(sources.filter((_, idx) => idx !== i))}
            >
              Remove
            </Button>
          </Group>
          <JsonInput
            label="Actor input"
            description="Use {keywords}, {location} or {city} (the part before the first comma); they are filled from each search query."
            value={s.inputText}
            onChange={(v) => update(i, { inputText: v })}
            validationError="Not valid JSON"
            formatOnBlur
            autosize
            minRows={3}
          />
        </Stack>
      ))}
      <Group gap="xs">
        {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((key) => (
          <Button
            key={key}
            size="compact-sm"
            variant="default"
            disabled={has(PRESETS[key].actor)}
            onClick={() => onChange([...sources, toApifyForm(PRESETS[key])])}
          >
            Add {PRESETS[key].name}
          </Button>
        ))}
        <Button
          size="compact-sm"
          variant="subtle"
          onClick={() => onChange([...sources, toApifyForm({
            name: '', actor: '', label: 'apify', enabled: true, max_items: 25, max_charge_usd: 0.1,
            input: { keywords: '{keywords}', location: '{location}' },
          })])}
        >
          Add other actor
        </Button>
      </Group>
    </Stack>
  )
}

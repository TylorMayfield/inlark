import { Button, IconButton, Notice, Select } from '@inlark/ui'
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from '@inlark/ui/icons'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { JiraAccount } from '../jira/contracts'
import { jiraError } from '../jira/model'
import { LoadingState } from '../LoadingStates'
import type { ZephyrCaseDetail, ZephyrCaseStep, ZephyrSaved } from './contracts'
import {
  caseChange,
  caseValue,
  emptyCase,
  isChanged,
  moveStep,
  movesSteps,
  newStep,
  parsed,
  rebase,
  written,
  type CaseDraft,
  type CaseValue,
  type StepValue,
} from './forms'
import { draft, useCase, useOptions, useZephyr } from './runtime'
import { Destination, Field, FolderSelect, Grow, modifier } from './ZephyrFields'
import { ZephyrPictures } from './ZephyrText'

export const newCase = 'new'
const slot = (key: string) => `case-${key}`
export const readCaseDraft = (site: string, key: string) =>
  parsed<CaseDraft>(draft.read(site, slot(key), 'form'))
const keepCaseDraft = (site: string, key: string, value: CaseDraft | null) =>
  draft.write(site, slot(key), 'form', value && JSON.stringify(value))

/** Writes a new test case, or changes one. What is typed stays on this device until it is saved. */
export function CaseEditor({
  id,
  account,
  projects,
  place,
  close,
}: {
  /** Its key, or `newCase`. */
  id: string
  account: JiraAccount
  /** Where a new one can go. */
  projects: string[]
  /** The folder that is open, for a new one. */
  place: { project: string; folder: string }
  close: () => void
}) {
  const [problem, setProblem] = useState('')
  const shared = { id, account, close, problem, setProblem }
  if (id !== newCase) return <Existing {...shared} />
  const base = emptyCase(place.project, place.folder)
  return (
    <Form
      {...shared}
      projects={projects}
      start={readCaseDraft(account.site, newCase) ?? { revision: '', base, value: base }}
    />
  )
}

type Shared = {
  id: string
  account: JiraAccount
  close: () => void
  problem: string
  setProblem: (problem: string) => void
}

function Existing(shared: Shared) {
  const { id, account, close } = shared
  const { data: detail, error, refetch } = useCase(account, id)
  if (!detail)
    return (
      <article className="jira-ticket" aria-label={`Edit ${id}`}>
        <Bar title={id} close={close} />
        <div className="jira-ticket-body">
          {error ? (
            <Notice
              layout="page"
              title="This test case couldn’t be opened."
              action={{ label: 'Try again', run: () => void refetch() }}
            >
              {jiraError(error).message}
            </Notice>
          ) : (
            <LoadingState label="Loading test case" className="jira-loading">
              {[88, 94, 72].map((width) => (
                <i key={width} className="loading-line" style={{ width: `${width}%` }} />
              ))}
            </LoadingState>
          )}
        </div>
      </article>
    )
  const base = caseValue(detail)
  const kept = readCaseDraft(account.site, id)
  const start = kept ? rebase(kept, detail) : { revision: detail.revision, base, value: base }
  return (
    // Another version starts the form anew, with what was typed carried over.
    <Form
      key={detail.revision}
      {...shared}
      detail={detail}
      start={start ?? kept!}
      stale={!start}
      reload={() => void refetch()}
    />
  )
}

function Bar({ title, close }: { title: string; close: () => void }) {
  return (
    <header className="jira-ticket-bar">
      <IconButton label="Close (Esc)" className="jira-back" onClick={close}>
        <ArrowLeft size={16} aria-hidden />
      </IconButton>
      <span className="truncate text-muted">{title}</span>
    </header>
  )
}

function Form({
  id,
  account,
  close,
  problem,
  setProblem,
  projects,
  detail,
  start,
  stale,
  reload,
}: Shared & {
  projects?: string[]
  detail?: ZephyrCaseDetail
  start: CaseDraft
  /** Someone else changed the same steps, so this can't be saved any more. */
  stale?: boolean
  reload?: () => void
}) {
  const { services, client, caseSaved, select, setEditing } = useZephyr()
  const { site } = account
  const [{ base, value, revision }, setDraft] = useState(start)
  const options = useOptions(account, value.project, 'case')
  const body = useRef<HTMLFormElement>(null)
  const isNew = id === newCase
  const changed = isChanged(base, value)
  const locked = detail?.locked ?? []
  const failure = options.error && jiraError(options.error)

  function change(part: Partial<CaseValue>) {
    const next = { revision, base, value: { ...value, ...part } }
    setDraft(next)
    // Kept even when only a choice differs. An untouched form leaves nothing behind.
    keepCaseDraft(site, id, isChanged(base, next.value) ? next : null)
  }
  const save = useMutation<ZephyrSaved, unknown, void>(
    {
      mutationFn: () =>
        isNew
          ? services.createCase(value.project, caseChange(emptyCase(value.project), value))
          : services.saveCase(id, revision, caseChange(base, value)),
      onMutate: () => setProblem(''),
      onSuccess: ({ key, detail: saved, problem: part }) => {
        keepCaseDraft(site, id, null)
        if (part) {
          // What wasn't saved stays in the form, now as a change to what was.
          keepCaseDraft(
            site,
            key,
            isNew
              ? { revision: '', base: { ...value, steps: [] }, value }
              : { revision, base, value },
          )
          setProblem(part)
        }
        if (saved) caseSaved(site, saved)
        else void client.invalidateQueries({ queryKey: ['case', site, key] })
        if (isNew) {
          select(key)
          if (!saved) void client.invalidateQueries({ queryKey: ['library'] })
        }
        setEditing(part ? key : '')
      },
      onError: (cause) => {
        const failed = jiraError(cause)
        setProblem(failed.message)
        body.current?.scrollTo({ top: 0 })
        // It may be because of someone else's change, which the form can often take in.
        if (failed.kind !== 'network') reload?.()
      },
    },
    client,
  )
  const busy = save.isPending
  const ready = !!value.name.trim() && changed && !stale && !busy
  function discard() {
    keepCaseDraft(site, id, null)
    setProblem('')
    close()
  }
  useEffect(() => {
    if (isNew) body.current?.querySelector<HTMLElement>('[data-first]')?.focus()
    // Starting anew with someone else's changes takes the focus away, and the keys with it.
    else if (document.activeElement === document.body) body.current?.focus()
  }, [isNew])

  const text = (field: 'objective' | 'precondition', label: string, placeholder: string) => (
    <Field
      label={label}
      note={
        locked.includes(field) &&
        'This has formatting or pictures, so it can only be changed in Jira.'
      }
    >
      {(fieldId) => (
        <Grow
          id={fieldId}
          value={value[field]}
          placeholder={placeholder}
          readOnly={busy}
          disabled={locked.includes(field)}
          pictures={detail?.pictures[field]}
          onChange={(event) => change({ [field]: event.currentTarget.value })}
        />
      )}
    </Field>
  )
  const usual = isNew ? [{ value: '', label: 'Default' }] : []
  return (
    <article className="jira-ticket" aria-label={isNew ? 'New test case' : `Edit ${id}`}>
      <Bar title={isNew ? 'New test case' : `Editing ${id}`} close={close} />
      <form
        ref={body}
        tabIndex={-1}
        className="jira-ticket-body zephyr-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (ready) save.mutate()
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            if (ready) save.mutate()
          } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement)
            event.preventDefault()
          else if (
            event.key === 'Escape' &&
            (event.target instanceof HTMLInputElement ||
              event.target instanceof HTMLTextAreaElement)
          ) {
            event.preventDefault()
            event.stopPropagation()
            event.target.blur()
          }
        }}
      >
        <ZephyrPictures
          open={() =>
            void services
              .open(detail!.url)
              .catch(() => setProblem('Could not open this in your browser.'))
          }
        >
          {problem && !stale && <Notice onDismiss={() => setProblem('')}>{problem}</Notice>}
          {stale && (
            <Notice
              tone="warning"
              action={{
                label: 'Use the new version',
                run: () => {
                  keepCaseDraft(site, id, null)
                  const next = caseValue(detail!)
                  setProblem('')
                  setDraft({ revision: detail!.revision, base: next, value: next })
                  setEditing('')
                },
              }}
            >
              Someone changed these steps in Zephyr after you started, so yours can’t be saved. Copy
              what you need before you go on.
            </Notice>
          )}
          {failure && (
            <Notice
              tone="warning"
              action={{ label: 'Try again', run: () => void options.refetch() }}
            >{`The choices for this project couldn’t be read. ${failure.message}`}</Notice>
          )}
          <Field label="Name">
            {(fieldId) => (
              <input
                id={fieldId}
                data-first
                type="text"
                className="zephyr-name"
                maxLength={255}
                placeholder="What should work?"
                value={value.name}
                readOnly={busy}
                onChange={(event) => change({ name: event.currentTarget.value })}
              />
            )}
          </Field>
          <div className="zephyr-fields">
            {isNew && projects && (
              <Field label="Project">
                {(fieldId) => (
                  <Select
                    id={fieldId}
                    value={value.project}
                    disabled={busy}
                    options={projects.map((key) => ({ value: key, label: key }))}
                    onValueChange={(project) =>
                      change({ project, folder: '0', state: '', priority: '' })
                    }
                  />
                )}
              </Field>
            )}
            <Field label="Folder">
              {(fieldId) => (
                <FolderSelect
                  id={fieldId}
                  folders={options.data?.folders ?? []}
                  value={value.folder}
                  disabled={busy || !options.data}
                  choose={(folder) => change({ folder })}
                />
              )}
            </Field>
            <Field label="Status">
              {(fieldId) => (
                <Select
                  id={fieldId}
                  value={value.state}
                  disabled={busy || !options.data}
                  options={[
                    ...usual,
                    ...(options.data?.states ?? []).map((state) => ({
                      value: String(state.id),
                      label: state.name,
                    })),
                  ]}
                  onValueChange={(state) => change({ state })}
                />
              )}
            </Field>
            <Field label="Priority">
              {(fieldId) => (
                <Select
                  id={fieldId}
                  value={value.priority}
                  disabled={busy || !options.data}
                  options={[
                    ...usual,
                    ...(options.data?.priorities ?? []).map((priority) => ({
                      value: String(priority.id),
                      label: priority.name,
                    })),
                  ]}
                  onValueChange={(priority) => change({ priority })}
                />
              )}
            </Field>
          </div>
          <Field label="Labels">
            {(fieldId) => (
              <input
                id={fieldId}
                type="text"
                placeholder="Separate labels with commas"
                value={value.labels}
                readOnly={busy}
                onChange={(event) => change({ labels: event.currentTarget.value })}
              />
            )}
          </Field>
          {text('objective', 'Objective', 'What does this test make sure of?')}
          {text('precondition', 'Before you start', 'What has to be in place first?')}
          {value.script !== null ? (
            <Field
              label="Instructions"
              note={
                locked.includes('script') &&
                'These have formatting or pictures, so they can only be changed in Jira.'
              }
            >
              {(fieldId) => (
                <Grow
                  id={fieldId}
                  data-code
                  value={value.script!}
                  readOnly={busy}
                  disabled={locked.includes('script')}
                  pictures={detail?.pictures.script}
                  onChange={(event) => change({ script: event.currentTarget.value })}
                />
              )}
            </Field>
          ) : (
            <StepsEditor
              steps={value.steps}
              busy={busy}
              moved={!isNew && movesSteps(base, value)}
              pictures={(step) =>
                stale || step.from === null ? undefined : detail?.steps[step.from]?.pictures
              }
              change={(steps) => change({ steps })}
            />
          )}
          <footer className="zephyr-form-bar">
            <Destination project={value.project} account={account} />
            <span className="flex-1" />
            <Button variant="ghost" disabled={busy} onClick={discard}>
              {changed ? 'Discard' : 'Cancel'}
            </Button>
            <Button type="submit" variant="primary" disabled={!ready} title={`${modifier}↵`}>
              {busy ? 'Saving…' : isNew ? 'Create in Zephyr' : 'Save to Zephyr'}
            </Button>
          </footer>
        </ZephyrPictures>
      </form>
    </article>
  )
}

const parts = [
  { field: 'action', label: 'Do', placeholder: 'What to do' },
  { field: 'data', label: 'Data', placeholder: 'What to use, if anything' },
  { field: 'expected', label: 'Expected', placeholder: 'What should happen' },
] as const

function StepsEditor({
  steps,
  busy,
  moved,
  pictures,
  change,
}: {
  steps: StepValue[]
  busy: boolean
  /** Steps that are in Zephyr were taken out or moved. */
  moved: boolean
  pictures: (step: StepValue) => ZephyrCaseStep['pictures'] | undefined
  change: (steps: StepValue[]) => void
}) {
  const list = useRef<HTMLOListElement>(null)
  const [focus, setFocus] = useState('')
  useEffect(() => {
    if (!focus) return
    list.current?.querySelector<HTMLElement>(`[data-step="${focus}"] textarea`)?.focus()
    setFocus('')
  }, [focus])
  function add(after = steps.length - 1) {
    const step = newStep()
    change([...steps.slice(0, after + 1), step, ...steps.slice(after + 1)])
    setFocus(step.id)
  }
  return (
    <section className="zephyr-field" aria-label="Steps">
      <h3>
        Steps <span className="text-faint tabular-nums">{written(steps).length || ''}</span>
      </h3>
      <ol ref={list} className="zephyr-steps zephyr-steps-edit">
        {steps.map((step, index) => (
          <li key={step.id} data-step={step.id}>
            <span className="zephyr-step-number" aria-hidden>
              {index + 1}
            </span>
            {step.calls ? (
              <p className="zephyr-text">Do the steps of {step.calls}</p>
            ) : (
              <div className="zephyr-step-fields">
                {parts.map(({ field, label, placeholder }) => {
                  // A label would press the picture inside it.
                  const Row = pictures(step)?.[field] ? 'div' : 'label'
                  return (
                    <Row key={field}>
                      <span>{label}</span>
                      <Grow
                        aria-label={`${label}, step ${index + 1}`}
                        placeholder={placeholder}
                        value={step[field]}
                        readOnly={busy}
                        disabled={step.locked.includes(field)}
                        pictures={pictures(step)?.[field]}
                        title={
                          step.locked.includes(field)
                            ? 'This has formatting or pictures, so it can only be changed in Jira.'
                            : undefined
                        }
                        onChange={(event) => {
                          const text = event.currentTarget.value
                          change(
                            steps.map((item) =>
                              item.id === step.id ? { ...item, [field]: text } : item,
                            ),
                          )
                        }}
                      />
                    </Row>
                  )
                })}
              </div>
            )}
            <span className="zephyr-step-tools">
              <IconButton
                label={`Move step ${index + 1} up`}
                disabled={busy || !index}
                onClick={() => change(moveStep(steps, index, -1))}
              >
                <ArrowUp size={14} aria-hidden />
              </IconButton>
              <IconButton
                label={`Move step ${index + 1} down`}
                disabled={busy || index === steps.length - 1}
                onClick={() => change(moveStep(steps, index, 1))}
              >
                <ArrowDown size={14} aria-hidden />
              </IconButton>
              <IconButton
                label={`Remove step ${index + 1}`}
                disabled={busy}
                onClick={() => change(steps.filter((item) => item.id !== step.id))}
              >
                <Trash2 size={14} aria-hidden />
              </IconButton>
            </span>
          </li>
        ))}
      </ol>
      <Button size="small" className="mt-2" disabled={busy} onClick={() => add()}>
        <Plus size={13} aria-hidden /> Add step
      </Button>
      {moved && (
        <Notice tone="warning" className="mt-3">
          You removed or moved steps. If any of them have files attached in Zephyr, those files may
          be deleted or end up on another step. inlark can’t show such files, so check in Jira
          first.
        </Notice>
      )}
    </section>
  )
}

import type { RepositoryTask, RepositoryTaskImage } from '@inlark/core'
import { useRef, useState } from 'react'
import { useRepositoryServices } from './runtime'
import { useRepositoryPreference } from './useRepositoryPreference'
import { readTaskImage, taskImageSelectionError, validTaskImages } from './task-images'
import { repositoryError } from './presentation'

export function useTaskImages(task: RepositoryTask) {
  const services = useRepositoryServices().tasks
  const [images, setImages] = useRepositoryPreference(
    task.repositoryId,
    `task-images:${task.id}`,
    [],
    validTaskImages,
  )
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function add(files: File[]) {
    if (!files.length || pending.current) return
    const problem = taskImageSelectionError(images, files)
    setError(problem)
    if (problem) return
    pending.current = true
    setAdding(true)
    try {
      for (const file of files) {
        const image = await services.attachImage(task.repositoryId, task.id, {
          name: file.name || 'Pasted image.png',
          dataUrl: await readTaskImage(file),
        })
        setImages((current) =>
          current.some((item) => item.id === image.id) ? current : [...current, image],
        )
      }
    } catch (cause) {
      setError(repositoryError(cause, 'Could not attach this image. Try again.'))
    } finally {
      pending.current = false
      setAdding(false)
    }
  }
  return {
    images,
    adding,
    error,
    add,
    remove: (id: string) => {
      setImages((current) => current.filter((image) => image.id !== id))
      setError('')
    },
    sent: (sent: RepositoryTaskImage[]) =>
      setImages((current) => current.filter((image) => !sent.some((item) => item.id === image.id))),
  }
}

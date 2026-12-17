import type { ManualChannelRequest } from '@aitube/contracts'

export interface ManualChannelFormState {
  ok: boolean
  message: string
  confirmation?: Pick<ManualChannelRequest, 'input' | 'note'>
}

export function readManualChannelForm(form: FormData): ManualChannelRequest | null {
  const input = form.get('input')
  const note = form.get('note')
  if (typeof input !== 'string' || (note !== null && typeof note !== 'string')) return null
  return {
    input,
    ...(note ? { note } : {}),
    ...(form.get('confirmRejected') === 'true' ? { confirmRejected: true } : {}),
  }
}

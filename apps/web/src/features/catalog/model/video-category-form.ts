export interface VideoCategoryFormState {
  ok: boolean
  message: string
}

export type VideoCategoryFormAction = (
  videoId: string,
  state: VideoCategoryFormState | undefined,
  formData: FormData,
) => Promise<VideoCategoryFormState>

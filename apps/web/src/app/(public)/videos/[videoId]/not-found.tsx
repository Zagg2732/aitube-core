import { MissingVideo } from '@/features/public-video/components/MissingVideo'

/** 상세 API가 404·400이면 page의 notFound()가 이 화면을 404 상태로 그린다 */
export default function VideoNotFound() {
  return <MissingVideo />
}

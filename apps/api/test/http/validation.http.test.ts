// 기본 Oxc 변환기의 emitDecoratorMetadata와 AppModule 전역 APP_PIPE(ValidationPipe)가 테스트에서도 동일하게 동작하는지 검증한다.
// 프로덕션 엔드포인트를 늘리지 않기 위해 mock DTO·컨트롤러는 이 테스트 파일 안에만 둔다.
import { Body, Controller, type INestApplication, Post } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { IsInt, IsString, Max, Min, MinLength } from 'class-validator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../../src/app.module.js'

class SyntheticRequestDto {
  @IsString()
  @MinLength(2)
  name!: string

  @IsInt()
  @Min(1)
  @Max(100)
  limit!: number
}

@Controller('__synthetic/validation')
class SyntheticValidationController {
  @Post()
  echo(@Body() body: SyntheticRequestDto) {
    return {
      isDtoInstance: body instanceof SyntheticRequestDto,
      constructorName: body.constructor.name,
      name: body.name,
      limit: body.limit,
    }
  }
}

let app: INestApplication
let endpointUrl: URL

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [SyntheticValidationController],
  }).compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  endpointUrl = new URL('/__synthetic/validation', await app.getUrl())
})

afterAll(async () => {
  await app?.close()
})
// tsconfig.json의 "emitDecoratorMetadata": true와 AppModule의 APP_PIPE(ValidationPipe)가 테스트에서도 동일하게 동작하는지 검증한다.
describe('전역 ValidationPipe와 데코레이터 메타데이터 검증', () => {
  it('잘못된 형식의 요청 본문은 400 Bad Request를 반환한다', async () => {
    const response = await postJson({ name: 'a', limit: 0 })
    const body = (await response.json()) as { statusCode: number; message: string[] }

    expect(response.status).toBe(400)
    expect(body.statusCode).toBe(400)
    expect(Array.isArray(body.message)).toBe(true)
    expect(body.message.length).toBeGreaterThanOrEqual(2)
  })

  it('DTO에 정의되지 않은 필드가 포함되면 forbidNonWhitelisted로 400을 반환한다', async () => {
    const response = await postJson({ name: 'mock', limit: 10, extra: 'unexpected' })
    const body = (await response.json()) as { statusCode: number; message: string[] }

    expect(response.status).toBe(400)
    expect(body.statusCode).toBe(400)
    expect(body.message.some((line) => line.includes('extra'))).toBe(true)
  })

  it('정상 요청 본문은 SyntheticRequestDto 클래스 인스턴스로 변환되어 컨트롤러에 전달된다', async () => {
    const response = await postJson({ name: 'mock', limit: 25 })

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      isDtoInstance: true,
      constructorName: 'SyntheticRequestDto',
      name: 'mock',
      limit: 25,
    })
  })
})

function postJson(payload: unknown): Promise<Response> {
  return fetch(endpointUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

import { ValidationPipe } from '@nestjs/common'
import { SubmitAppealDto } from './dto'

/** Regression: subjectType was checked against the verification methods, so every appeal was refused. */
describe('SubmitAppealDto', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })
  const body = { subjectId: '11111111-1111-4111-8111-111111111111', reason: 'I was there and the photos show it.' }
  const check = (subjectType: string) => pipe.transform({ ...body, subjectType }, { type: 'body', metatype: SubmitAppealDto })

  it.each(['REVIEW', 'VERIFICATION', 'REPORT'])('accepts an appeal about a %s', async subjectType => {
    await expect(check(subjectType)).resolves.toMatchObject({ subjectType })
  })

  it('refuses a subject nobody can appeal', async () => {
    await expect(check('EMAIL')).rejects.toThrow()
  })
})

import { validate } from 'class-validator'
import { HasText } from './has-text'

class Sample {
  @HasText(3)
  title!: string
}

async function errors(title: unknown) {
  const sample = Object.assign(new Sample(), { title })
  return (await validate(sample)).map(error => Object.values(error.constraints ?? {})).flat()
}

describe('HasText', () => {
  it('refuses a title of only spaces, or too few letters once trimmed', async () => {
    expect(await errors('     ')).toEqual(['title must have at least 3 characters that are not spaces'])
    expect(await errors('  a  ')).toHaveLength(1)
    expect(await errors('\t\n ')).toHaveLength(1)
    expect(await errors(42)).toHaveLength(1)
  })

  it('accepts a real title, with or without spaces around it', async () => {
    expect(await errors('Oak bookcase')).toEqual([])
    expect(await errors('  Oak  ')).toEqual([])
  })
})

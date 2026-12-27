import { ValidateBy, ValidationOptions, buildMessage } from 'class-validator'

/**
 * Like MinLength, but counts only what is left once spaces at either end are
 * gone, so a title of only spaces, or "  a  ", is refused instead of saved.
 */
export function HasText(min: number, options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'hasText',
      constraints: [min],
      validator: {
        validate: (value: unknown) => typeof value === 'string' && value.trim().length >= min,
        defaultMessage: buildMessage(
          eachPrefix => `${eachPrefix}$property must have at least ${min} characters that are not spaces`,
          options
        )
      }
    },
    options
  )
}

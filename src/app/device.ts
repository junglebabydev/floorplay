/** Too narrow for the tools beside the plan: they go below it. The same width as Tailwind's `md`. */
export const narrow = (): boolean => typeof matchMedia === 'function' && matchMedia('(max-width: 767px)').matches

/** Phones and tablets: a finger is the main way to point, so there is no keyboard or mouse to count on. */
export const onTouch = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

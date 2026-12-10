/** Legacy empty JSON arrays mean no qualifications; nonempty arrays must still fail validation. */
export const normalizeEmptyQualifications = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 0 ? {} : value;
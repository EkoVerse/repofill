// One error type for everything a person can fix.
// `problems` is a list of plain-English sentences.
export class RepofillError extends Error {
  constructor(problems, kind = 'general') {
    const list = Array.isArray(problems) ? problems : [problems];
    super(list.join('\n'));
    this.name = 'RepofillError';
    this.problems = list;
    this.kind = kind; // 'config' | 'answers' | 'template' | 'general'
  }
}

// TIMELINE (investigation): when the page reached each step, in epoch ms.
export const marks: [string, number][] = [];
export function mark(what: string): void {
  marks.push([what, Date.now()]);
}

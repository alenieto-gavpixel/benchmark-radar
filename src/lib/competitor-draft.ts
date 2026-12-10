export async function prepareCompetitorsForMap<T>(options: {
  count: number;
  interviewPrefillPending: boolean;
  saveFirstMessage: string;
  countMessage: string;
  save: () => Promise<T>;
}): Promise<T> {
  if (options.interviewPrefillPending) {
    throw new Error(options.saveFirstMessage);
  }
  if (options.count < 3 || options.count > 4) {
    throw new Error(options.countMessage);
  }
  return options.save();
}

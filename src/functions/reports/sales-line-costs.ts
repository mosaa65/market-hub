export const salesLineCostsFn = async (args: { data: any }) => {
  return { costs: (args.data.lines || []).map(() => null) };
};

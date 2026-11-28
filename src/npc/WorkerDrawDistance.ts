export function workerDrawDistanceSq(performanceMode: boolean): number {
  return (performanceMode ? 60 : 90) ** 2;
}

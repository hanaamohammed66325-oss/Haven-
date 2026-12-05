/** Shared by page rasters and thumbnails. Interaction owns the main thread;
 * PDF continuations yield until every editor has released its interaction. */
export function createNoteRenderScheduler() {
  type Job = { run: () => Promise<void>; priority: () => number; current: () => boolean; resolve: () => void; reject: (error: unknown) => void };
  const jobs: Job[] = [], owners = new Set<object>(), moving = new Set<object>(), waiting = new Set<() => void>();
  const blocked = (priority: number) => owners.size > 0 || (moving.size > 0 && priority < 3);
  const running = new Set<Job>();
  let scheduled = false;
  const foregroundRunning = () => [...running].some(job => job.priority() >= 2);
  const continuationBlocked = (priority: number) => blocked(priority) || (priority < 2 && foregroundRunning());
  const requestPump = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; pump(); });
  };
  const pump = () => {
    if (owners.size || foregroundRunning() || !jobs.length) return;
    jobs.sort((a,b) => b.priority() - a.priority());
    const candidate=jobs[0];
    if(blocked(candidate.priority()))return;
    // A thumbnail waiting on network/PDF continuation must never hold a visible
    // page behind it. One foreground page may bypass that one background job;
    // background continuations yield until the foreground page finishes.
    if(running.size && candidate.priority()<3)return;
    const job=jobs.shift()!;running.add(job);
    void (async()=>{
      try { if(job.current())await job.run();job.resolve(); } catch(error) {job.reject(error);}
      finally {
        running.delete(job);
        for(const wake of [...waiting])wake();
        setTimeout(requestPump,0);
      }
    })();
  };
  return {
    activity(owner: object, active: boolean, kind: 'ink' | 'navigation' = 'ink') {
      const collection = kind === 'navigation' ? moving : owners;
      if (active) collection.add(owner); else { owners.delete(owner); moving.delete(owner); }
      for (const wake of [...waiting]) wake(); requestPump();
    },
    schedule(run: () => Promise<void>, priority: () => number, current: () => boolean) {
      const result = new Promise<void>((resolve,reject) => { jobs.push({run,priority,current,resolve,reject}); });
      requestPump(); return result;
    },
    continuation(run: () => void, current: () => boolean, priority: () => number = () => 0) {
      let cancelled = false, timer: ReturnType<typeof setTimeout> | undefined;
      const wake = () => {
        if (cancelled || continuationBlocked(priority()) || timer !== undefined) return;
        timer = setTimeout(() => { timer = undefined; if (cancelled) return; if (continuationBlocked(priority())) return; waiting.delete(wake); if (current()) run(); }, 0);
      };
      waiting.add(wake); wake();
      return () => { cancelled = true; waiting.delete(wake); if (timer !== undefined) clearTimeout(timer); };
    },
  };
}

export const noteRenderScheduler = createNoteRenderScheduler();

import type { Db } from '../db/db.ts';

export interface JobContext {
  db: Db;
  log(message: string): void;
}

export interface JobDef {
  key: string;
  name: string;
  intervalSeconds: number;
  /** when false the job only runs when triggered manually */
  enabled?: boolean;
  run(ctx: JobContext): unknown | Promise<unknown>;
}

interface Running {
  def: JobDef;
  timer: NodeJS.Timeout | null;
  running: boolean;
  lastLog: string[];
}

export class JobScheduler {
  private readonly jobs = new Map<string, Running>();
  private db: Db | null = null;

  register(defs: JobDef[]): void {
    for (const def of defs) {
      if (this.jobs.has(def.key)) throw new Error(`Duplicate job key: ${def.key}`);
      this.jobs.set(def.key, { def, timer: null, running: false, lastLog: [] });
    }
  }

  list(): JobDef[] {
    return [...this.jobs.values()].map((j) => j.def).sort((a, b) => a.key.localeCompare(b.key));
  }

  /** Mirror job metadata into `job_runs` so the admin UI can show it. */
  syncRegistry(db: Db): void {
    this.db = db;
    for (const j of this.jobs.values()) {
      const existing = db.get<{ enabled: number }>('SELECT enabled FROM job_runs WHERE job_key = ?', j.def.key);
      if (!existing) db.insert('job_runs', { job_key: j.def.key, name: j.def.name, interval_seconds: j.def.intervalSeconds, enabled: j.def.enabled === false ? 0 : 1 });
      else db.run('UPDATE job_runs SET name = ?, interval_seconds = ? WHERE job_key = ?', j.def.name, j.def.intervalSeconds, j.def.key);
    }
  }

  start(db: Db): void {
    this.syncRegistry(db);
    for (const job of this.jobs.values()) {
      const row = db.get<{ enabled: number }>('SELECT enabled FROM job_runs WHERE job_key = ?', job.def.key);
      const enabled = job.def.enabled !== false && (row?.enabled ?? 1) === 1;
      if (job.timer) clearTimeout(job.timer);
      if (enabled && job.def.intervalSeconds > 0) {
        // stagger start so jobs don't all fire at once
        const delay = 15_000 + Math.floor(Math.random() * Math.min(job.def.intervalSeconds * 1000, 60_000));
        job.timer = setTimeout(() => this.loop(job), delay);
        job.timer.unref();
      }
    }
  }

  private loop(job: Running): void {
    void this.run(job.def.key).finally(() => {
      if (job.def.intervalSeconds > 0) {
        job.timer = setTimeout(() => this.loop(job), job.def.intervalSeconds * 1000);
        job.timer.unref();
      }
    });
  }

  stop(): void {
    for (const job of this.jobs.values()) {
      if (job.timer) clearTimeout(job.timer);
      job.timer = null;
    }
  }

  async run(key: string): Promise<{ status: string; message: string; durationMs: number }> {
    const job = this.jobs.get(key);
    if (!job) throw new Error(`Unknown job: ${key}`);
    if (job.running) return { status: 'skipped', message: '任务正在执行中', durationMs: 0 };
    if (!this.db) throw new Error('Scheduler not started');
    job.running = true;
    job.lastLog = [];
    const t0 = Date.now();
    let status = 'success';
    let message = 'ok';
    let durationMs = 0;
    try {
      await job.def.run({ db: this.db, log: (m) => job.lastLog.push(m) });
    } catch (err) {
      status = 'failed';
      message = err instanceof Error ? err.message : String(err);
      console.error(`[job:${key}]`, err);
    } finally {
      job.running = false;
      durationMs = Date.now() - t0;
      try {
        this.db.run(
          'UPDATE job_runs SET last_run_at = ?, last_status = ?, last_message = ?, last_duration_ms = ?, run_count = run_count + 1, next_run_at = ? WHERE job_key = ?',
          new Date().toISOString(),
          status,
          message.slice(0, 2000),
          durationMs,
          job.def.intervalSeconds > 0 ? new Date(Date.now() + job.def.intervalSeconds * 1000).toISOString() : null,
          key,
        );
      } catch (err) {
        console.error(`[job:${key}] failed to record run`, err);
      }
      console.log(`[job:${key}] ${status} in ${durationMs}ms – ${message}`);
    }
    return { status, message, durationMs };
  }

  isRunning(key: string): boolean {
    return this.jobs.get(key)?.running ?? false;
  }

  logs(key: string): string[] {
    return this.jobs.get(key)?.lastLog ?? [];
  }
}

export const scheduler = new JobScheduler();

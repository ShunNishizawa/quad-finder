import { useEffect, useState } from 'react';
import { cancelTransfer } from '../lib/actions';
import { PROGRESS_DELAY_MS, progressText, shouldShowProgress } from '../lib/progress';
import { useJobStore, type Job } from '../lib/store';

export function TransferProgress() {
  const jobs = useJobStore((s) => s.jobs);
  return (
    <section className="transfer-progress" aria-label="ファイル操作の進み具合">
      {jobs.map((job) => <TransferJob key={job.id} job={job} />)}
    </section>
  );
}

function TransferJob({ job }: { job: Job }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const showWhenReady = () => {
      const elapsed = performance.now() - job.startedAt;
      if (shouldShowProgress(elapsed)) setVisible(true);
      else timer = setTimeout(showWhenReady, PROGRESS_DELAY_MS - elapsed + 1);
    };
    showWhenReady();
    return () => clearTimeout(timer);
  }, [job.startedAt]);

  if (!visible) return null;

  const { progress } = job;
  const text = progress && progressText(progress);
  const operation = job.kind === 'copy' ? 'コピー' : '移動';
  const label = `“${job.destination}” へ${operation}中`;
  const max = progress?.totalBytes || progress?.totalItems || 0;
  const value = progress?.totalBytes ? progress.doneBytes : progress?.doneItems ?? 0;
  return (
    <div className="transfer-job">
      <div className="transfer-job-heading">
        <span title={label}>{label}</span>
        {text && <span> — {text.items}</span>}
        <button
          type="button"
          aria-label={`${operation}を中止`}
          title={`${operation}を中止`}
          disabled={job.cancelling}
          onClick={() => void cancelTransfer(job.id)}
        >×</button>
      </div>
      <div className="transfer-job-details">
        <span title={progress?.current}>{job.cancelling ? '中止中…' : progress ? progress.current : '項目を数えています…'}</span>
        {text?.bytes && <span>{text.bytes}</span>}
      </div>
      <progress aria-label={label} max={max || 1} value={max ? Math.min(max, value) : undefined} />
    </div>
  );
}

import type { MemberRating } from '@mu/shared';
import { useEffect, useState } from 'preact/hooks';
import { Avatar } from '@/components/common/Avatar';
import { Modal } from '@/components/common/Modal';
import { Spinner } from '@/components/common/Spinner';
import { api } from '@/services/api';
import { getRatingColor } from '@/utils/rating-color';
import { relativeTime } from '@/utils/time-format';
import styles from './MemberRatingsModal.module.scss';

interface MemberRatingsModalProps {
	isOpen: boolean;
	onClose: () => void;
	movieId: string;
	movieTitle: string;
}

/**
 * Every member's rating for a movie (latest first), under a summary of the
 * average, the count and a 1–10 spread. Opened from the Mu badge on the
 * movie page.
 */
export function MemberRatingsModal({
	isOpen,
	onClose,
	movieId,
	movieTitle,
}: MemberRatingsModalProps) {
	const [rows, setRows] = useState<MemberRating[] | null>(null);
	const [error, setError] = useState(false);

	useEffect(() => {
		if (!isOpen) return;
		let live = true;
		setRows(null);
		setError(false);
		api.get<MemberRating[]>(`/entities/movie/${encodeURIComponent(movieId)}/ratings`)
			.then((r) => live && setRows(Array.isArray(r) ? r : []))
			.catch(() => live && setError(true));
		return () => {
			live = false;
		};
	}, [isOpen, movieId]);

	const count = rows?.length ?? 0;
	const avg = count > 0 ? rows!.reduce((s, r) => s + r.rating, 0) / count : null;
	// Spread over whole-point buckets 1–10 (0.x counts as 1).
	const buckets = Array.from(
		{ length: 10 },
		(_, i) =>
			(rows ?? []).filter((r) => Math.min(10, Math.max(1, Math.round(r.rating))) === i + 1)
				.length,
	);
	const peak = Math.max(1, ...buckets);

	return (
		<Modal isOpen={isOpen} onClose={onClose} title="Mu Ratings" size="sm">
			<div class={styles.body}>
				{error ? (
					<p class={styles.empty}>Could not load the ratings.</p>
				) : rows == null ? (
					<div class={styles.loading}>
						<Spinner />
					</div>
				) : (
					<>
						<div class={styles.summary}>
							<div class={styles.avgBlock}>
								<span
									class={styles.avg}
									style={avg != null ? { color: getRatingColor(avg) } : undefined}
								>
									{avg != null ? avg.toFixed(1) : '--'}
								</span>
								<span class={styles.avgMax}>/ 10</span>
							</div>
							<div class={styles.summaryInfo}>
								<span class={styles.summaryTitle}>{movieTitle}</span>
								<span class={styles.summaryCount}>
									{count} member {count === 1 ? 'rating' : 'ratings'}
								</span>
								<div class={styles.spread} aria-hidden="true">
									{buckets.map((n, i) => (
										<span
											key={i}
											class={styles.spreadBar}
											title={`${i + 1}: ${n}`}
											style={{
												height: `${Math.max(8, (n / peak) * 100)}%`,
												background:
													n > 0 ? getRatingColor(i + 1) : undefined,
											}}
										/>
									))}
								</div>
							</div>
						</div>

						{count === 0 ? (
							<p class={styles.empty}>No member ratings yet.</p>
						) : (
							<ul class={styles.list}>
								{rows.map((r) => {
									const name = r.displayName || r.username;
									return (
										<li key={r.userId} class={styles.row}>
											<Avatar name={name} src={r.avatarUrl} size={32} />
											<a
												class={styles.name}
												href={`/profile/${encodeURIComponent(r.username)}`}
												onClick={onClose}
											>
												{name}
											</a>
											<span
												class={styles.date}
												title={new Date(r.ratedAt).toLocaleString()}
											>
												{relativeTime(r.ratedAt)}
											</span>
											<span
												class={styles.rating}
												style={{ color: getRatingColor(r.rating) }}
											>
												{r.rating.toFixed(1)}
											</span>
										</li>
									);
								})}
							</ul>
						)}
					</>
				)}
			</div>
		</Modal>
	);
}

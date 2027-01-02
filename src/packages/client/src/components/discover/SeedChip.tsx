import { Link } from '@/components/common/Link';
import styles from './SeedChip.module.scss';

interface SeedChipProps {
	label: string;
	onRemove: () => void;
	/** Visual variant — defaults to movie. */
	kind?: 'movie' | 'person';
	/** Details page; the label becomes a link when set. */
	href?: string;
}

/**
 * Pill showing one seed (movie or person) feeding the recommendation
 * request. The label opens the seed's page (when `href` is set); the ×
 * removes the seed. Person chips have a slightly different tint plus a
 * leading 👤 glyph so they're scannable in mixed lists.
 */
export function SeedChip({ label, onRemove, kind = 'movie', href }: SeedChipProps) {
	return (
		<span class={`${styles.chip} ${kind === 'person' ? styles.person : ''}`}>
			{href ? (
				<Link href={href} class={`${styles.label} ${styles.link}`} title={`Open ${label}`}>
					{label}
				</Link>
			) : (
				<span class={styles.label}>{label}</span>
			)}
			<button
				type="button"
				class={styles.x}
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					onRemove();
				}}
				aria-label={`Remove ${label}`}
				title="Remove"
			>
				×
			</button>
		</span>
	);
}

/**
 * One visibility rule for the Mu (member average) rating, shared by the card
 * chips (`MovieScoreChips`) and the movie page badge (`ExternalRatings`).
 *
 * Show it when at least one member OTHER than the viewer rated the movie:
 * - `viewerRated` known (true/false): exclude the viewer's own rating.
 * - `viewerRated` unknown (undefined): show when `count > 0`.
 */
export function shouldShowMuRating(
	count: number | null | undefined,
	viewerRated?: boolean,
): boolean {
	const total = count ?? 0;
	const others = viewerRated === true ? total - 1 : total;
	return others > 0;
}

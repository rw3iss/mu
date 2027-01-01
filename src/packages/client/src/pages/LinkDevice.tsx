import type { ApiScope, DeviceLookupResponse } from '@mu/shared';
import { useEffect, useState } from 'preact/hooks';
import { Button } from '@/components/common/Button';
import devStyles from '@/components/developer/Developer.module.scss';
import { ScopePicker } from '@/components/developer/ScopePicker';
import { developerService } from '@/services/developer.service';
import styles from './LinkDevice.module.scss';

interface LinkProps {
	path?: string;
}

type Phase = 'enter' | 'review' | 'approved' | 'denied';

/**
 * `/link` — approve a device-pairing code shown by a TV/device app. The
 * signed-in member reviews the app and its permissions, then approves (the
 * device's poll then gets an app token for this member) or denies.
 */
export function LinkDevice(_props: LinkProps) {
	const initial = new URLSearchParams(window.location.search).get('code') ?? '';
	const [code, setCode] = useState(initial);
	const [phase, setPhase] = useState<Phase>('enter');
	const [info, setInfo] = useState<DeviceLookupResponse | null>(null);
	const [scopes, setScopes] = useState<ApiScope[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const lookup = async (c = code) => {
		if (!c.trim()) return;
		setBusy(true);
		setError(null);
		try {
			const r = await developerService.lookupDevice(c.trim());
			setInfo(r);
			setScopes(r.scopes);
			setPhase('review');
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Code not found');
		} finally {
			setBusy(false);
		}
	};

	useEffect(() => {
		if (initial) void lookup(initial);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const decide = async (approve: boolean) => {
		setBusy(true);
		setError(null);
		try {
			if (approve) await developerService.approveDevice(code.trim(), scopes);
			else await developerService.denyDevice(code.trim());
			setPhase(approve ? 'approved' : 'denied');
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Something went wrong');
		} finally {
			setBusy(false);
		}
	};

	return (
		<div class={styles.page}>
			<div class={styles.card}>
				<h1 class={styles.title}>Connect a device</h1>

				{phase === 'enter' && (
					<form
						class={styles.enter}
						onSubmit={(e) => {
							e.preventDefault();
							void lookup();
						}}
					>
						<p id="link-code-hint" class={devStyles.lede}>
							Enter the code shown on your TV or device.
						</p>
						<input
							type="text"
							class={styles.codeInput}
							aria-label="Device code"
							aria-describedby={
								error ? 'link-code-hint link-error' : 'link-code-hint'
							}
							aria-invalid={error ? true : undefined}
							value={code}
							placeholder="XXXX-XXXX"
							maxLength={9}
							autoFocus
							autoComplete="off"
							spellcheck={false}
							onInput={(e) =>
								setCode((e.target as HTMLInputElement).value.toUpperCase())
							}
						/>
						<Button type="submit" loading={busy} disabled={!code.trim()}>
							Continue
						</Button>
					</form>
				)}

				{phase === 'review' && info && (
					<div class={styles.review}>
						<div class={styles.app}>
							{info.app.iconUrl && (
								<img class={styles.icon} src={info.app.iconUrl} alt="" />
							)}
							<div>
								<div class={styles.appName}>
									{info.app.name}
									{info.app.official && (
										<span class={styles.badge}>Official</span>
									)}
								</div>
								{info.deviceName && (
									<div class={devStyles.muted}>{info.deviceName}</div>
								)}
								{info.app.description && (
									<p class={devStyles.lede}>{info.app.description}</p>
								)}
							</div>
						</div>
						<p class={devStyles.lede}>
							This app will act as you, with only these permissions. You can
							disconnect it at any time in Settings → Developer.
						</p>
						<ScopePicker
							value={scopes}
							onChange={setScopes}
							allowed={info.scopes}
							presets={false}
						/>
						<div class={devStyles.formActions}>
							<Button variant="ghost" onClick={() => decide(false)} disabled={busy}>
								Deny
							</Button>
							<Button
								onClick={() => decide(true)}
								loading={busy}
								disabled={scopes.length === 0}
							>
								Approve
							</Button>
						</div>
					</div>
				)}

				{phase === 'approved' && (
					<p class={styles.done}>
						Done. <strong>{info?.app.name}</strong> is connected. Go back to your device
						— it signs in within a few seconds.
					</p>
				)}
				{phase === 'denied' && (
					<p class={styles.done}>Denied. The device was not connected.</p>
				)}

				{error && (
					<p id="link-error" class={styles.error} role="alert">
						{error}
					</p>
				)}
			</div>
		</div>
	);
}

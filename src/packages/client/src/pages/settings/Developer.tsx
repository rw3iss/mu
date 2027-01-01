import {
	type ApiAppDto,
	type ApiScope,
	type ApiTokenDto,
	type ConnectedAppDto,
	type CreateApiTokenResponse,
	DEFAULT_DEVELOPER_POLICY,
	type DeveloperPolicy,
	SCOPE_PRESETS,
	scopesForRole,
} from '@mu/shared';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { Button } from '@/components/common/Button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CopyButton } from '@/components/common/CopyButton';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { Spinner } from '@/components/common/Spinner';
import { Switch } from '@/components/common/Switch';
import devStyles from '@/components/developer/Developer.module.scss';
import { ScopeChips, ScopePicker } from '@/components/developer/ScopePicker';
import { developerService } from '@/services/developer.service';
import { currentUser } from '@/state/auth.state';
import { notifyError, notifySuccess } from '@/state/notifications.state';
import { relativeTime } from '@/utils/time-format';
import styles from '../Settings.module.scss';

const MAX_TOKEN_DAY_OPTIONS = [0, 30, 90, 180, 365].map((d) => ({
	value: d,
	label: d === 0 ? 'No limit' : `${d} days`,
}));

const EXPIRY_OPTIONS = [
	{ value: 0, label: 'Never' },
	{ value: 30, label: '30 days' },
	{ value: 90, label: '90 days' },
	{ value: 365, label: '1 year' },
];

const errMsg = (e: unknown, fallback: string) =>
	e instanceof Error && e.message ? e.message : fallback;

function when(iso: string | null): string {
	return iso ? relativeTime(iso) : '—';
}

/** A list that failed to load: `undefined` = loading, `null` = error. */
type Loadable<T> = T[] | null | undefined;

/** Loading spinner / error + Retry / empty text for a `Loadable` list. */
function ListState<T>({
	items,
	empty,
	what,
	onRetry,
}: {
	items: Loadable<T>;
	empty: string;
	what: string;
	onRetry: () => void;
}) {
	if (items === undefined) {
		return (
			<div class={devStyles.empty}>
				<Spinner size="sm" label={`Loading ${what}`} />
			</div>
		);
	}
	if (items === null) {
		return (
			<div class={devStyles.empty} role="alert">
				<p class={devStyles.errorText}>Could not load {what}.</p>
				<Button size="sm" variant="secondary" onClick={onRetry}>
					Retry
				</Button>
			</div>
		);
	}
	return <div class={devStyles.empty}>{empty}</div>;
}

/**
 * Settings → Developer: the member's personal API tokens and connected apps;
 * admins also get the API policy, the app registry and every token.
 * See docs/help/developers.md.
 */
export function Developer() {
	const user = currentUser.value;
	const isAdmin = user?.role === 'admin';
	return (
		<div class={styles.panel}>
			<h2 class={styles.panelTitle}>Developer</h2>
			<p class={devStyles.lede}>
				Connect your own apps and scripts to Mu. Read the{' '}
				<a href="/help/developers">Developer Guide</a> and the{' '}
				<a href="/help/api">API Reference</a>.
			</p>
			<TokensSection role={user?.role ?? 'viewer'} />
			<ConnectedAppsSection />
			{isAdmin && <AdminSection />}
		</div>
	);
}

/* ── Personal tokens ──────────────────────────────────────── */

function TokensSection({ role }: { role: string }) {
	const [tokens, setTokens] = useState<Loadable<ApiTokenDto>>(undefined);
	const [creating, setCreating] = useState(false);
	const [revoke, setRevoke] = useState<ApiTokenDto | null>(null);

	const load = useCallback(() => {
		developerService
			.listTokens()
			.then((t) => setTokens(t.filter((x) => !x.app)))
			.catch(() => setTokens(null));
	}, []);
	useEffect(load, [load]);

	return (
		<section class={devStyles.section}>
			<div class={devStyles.sectionHead}>
				<h3 class={styles.sectionTitle}>Personal Access Tokens</h3>
				<Button size="sm" onClick={() => setCreating(true)}>
					New token
				</Button>
			</div>
			<p class={devStyles.lede}>
				A token acts as you, limited to the scopes you pick. Send it as{' '}
				<code>Authorization: Bearer mu_pat_…</code>.
			</p>
			<TokenTable tokens={tokens} onRevoke={setRevoke} onRetry={load} />
			{creating && (
				<CreateTokenModal role={role} onClose={() => setCreating(false)} onCreated={load} />
			)}
			<ConfirmDialog
				isOpen={!!revoke}
				onClose={() => setRevoke(null)}
				onConfirm={async () => {
					if (!revoke) return;
					try {
						await developerService.revokeToken(revoke.id);
						notifySuccess(`Revoked "${revoke.name}"`);
						load();
					} catch (e) {
						notifyError(errMsg(e, 'Could not revoke the token'));
					}
					setRevoke(null);
				}}
				title="Revoke token?"
				message={`Apps using "${revoke?.name ?? ''}" stop working at once. This cannot be undone.`}
				confirmLabel="Revoke"
				variant="danger"
			/>
		</section>
	);
}

function TokenTable({
	tokens,
	onRevoke,
	onRetry,
	showUser,
}: {
	tokens: Loadable<ApiTokenDto>;
	onRevoke: (t: ApiTokenDto) => void;
	onRetry: () => void;
	showUser?: boolean;
}) {
	if (!tokens || tokens.length === 0) {
		return <ListState items={tokens} empty="No tokens yet." what="tokens" onRetry={onRetry} />;
	}
	return (
		<div class={devStyles.tableWrap}>
			<table class={devStyles.table}>
				<thead>
					<tr>
						<th>Name</th>
						{showUser && <th>Member</th>}
						<th>Scopes</th>
						<th>Last used</th>
						<th>Expires</th>
						<th />
					</tr>
				</thead>
				<tbody>
					{tokens.map((t) => (
						<tr key={t.id}>
							<td>
								<div>{t.name}</div>
								<div class={`${devStyles.muted} ${devStyles.mono}`}>
									{t.prefix}…{t.app ? ` · ${t.app.name}` : ''}
								</div>
							</td>
							{showUser && <td>{t.user?.displayName || t.user?.username}</td>}
							<td>
								<ScopeChips scopes={t.scopes} />
							</td>
							<td class={devStyles.muted}>{when(t.lastUsedAt)}</td>
							<td class={devStyles.muted}>
								{t.expiresAt ? new Date(t.expiresAt).toLocaleDateString() : 'Never'}
							</td>
							<td>
								<Button size="sm" variant="danger" onClick={() => onRevoke(t)}>
									Revoke
								</Button>
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function CreateTokenModal({
	role,
	onClose,
	onCreated,
}: {
	role: string;
	onClose: () => void;
	onCreated: () => void;
}) {
	const allowed = scopesForRole(role);
	const [name, setName] = useState('');
	const [scopes, setScopes] = useState<ApiScope[]>(
		SCOPE_PRESETS[0]!.scopes.filter((s) => allowed.includes(s)),
	);
	const [days, setDays] = useState(0);
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<CreateApiTokenResponse | null>(null);

	const submit = async () => {
		setBusy(true);
		try {
			const r = await developerService.createToken({
				name,
				scopes,
				expiresInDays: days || null,
			});
			setResult(r);
			onCreated();
		} catch (e) {
			notifyError(errMsg(e, 'Could not create the token'));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			isOpen
			onClose={onClose}
			title={result ? 'Token created' : 'New personal token'}
			size="md"
			dismissible={!result}
		>
			{result ? (
				<div class={devStyles.form}>
					<p class={devStyles.warn}>Copy this token now. Mu will not show it again.</p>
					<div class={devStyles.secretBox}>
						<code class={devStyles.mono}>{result.secret}</code>
						<CopyButton text={result.secret} title="Copy token" />
					</div>
					<p class={devStyles.lede}>
						Scopes: <ScopeChips scopes={result.token.scopes} />
						{result.token.expiresAt
							? ` · expires ${new Date(result.token.expiresAt).toLocaleDateString()}`
							: ''}
					</p>
					<div class={devStyles.formActions}>
						<Button onClick={onClose}>Done</Button>
					</div>
				</div>
			) : (
				<div class={devStyles.form}>
					<label class={devStyles.field}>
						<span>Name</span>
						<input
							type="text"
							value={name}
							maxLength={80}
							placeholder="e.g. Living-room Roku"
							onInput={(e) => setName((e.target as HTMLInputElement).value)}
							autoFocus
						/>
					</label>
					<div class={devStyles.field}>
						<span>Scopes</span>
						<ScopePicker value={scopes} onChange={setScopes} allowed={allowed} />
					</div>
					<div class={devStyles.field}>
						<span id="token-expiry-label">Expires</span>
						<Select
							value={days}
							options={EXPIRY_OPTIONS}
							onChange={setDays}
							aria-labelledby="token-expiry-label"
						/>
					</div>
					<div class={devStyles.formActions}>
						<Button variant="ghost" onClick={onClose}>
							Cancel
						</Button>
						<Button
							onClick={submit}
							loading={busy}
							disabled={!name.trim() || scopes.length === 0}
						>
							Create token
						</Button>
					</div>
				</div>
			)}
		</Modal>
	);
}

/* ── Connected apps ───────────────────────────────────────── */

function ConnectedAppsSection() {
	const [apps, setApps] = useState<Loadable<ConnectedAppDto>>(undefined);
	const [disconnecting, setDisconnecting] = useState<ConnectedAppDto | null>(null);
	const [busy, setBusy] = useState(false);
	const load = useCallback(() => {
		developerService
			.listConnectedApps()
			.then(setApps)
			.catch(() => setApps(null));
	}, []);
	useEffect(load, [load]);

	const disconnect = async () => {
		const a = disconnecting;
		if (!a) return;
		setBusy(true);
		try {
			await developerService.disconnectApp(a.app.id);
			notifySuccess(`Disconnected ${a.app.name}`);
			load();
		} catch (e) {
			notifyError(errMsg(e, 'Could not disconnect the app'));
		} finally {
			setBusy(false);
			setDisconnecting(null);
		}
	};

	return (
		<section class={devStyles.section}>
			<h3 class={styles.sectionTitle}>Connected Apps</h3>
			<p class={devStyles.lede}>
				Apps you paired with a code at <a href="/link">/link</a>.
			</p>
			{!apps || apps.length === 0 ? (
				<ListState
					items={apps}
					empty="No connected apps."
					what="connected apps"
					onRetry={load}
				/>
			) : (
				<div class={devStyles.tableWrap}>
					<table class={devStyles.table}>
						<thead>
							<tr>
								<th>App</th>
								<th>Devices</th>
								<th>Last used</th>
								<th />
							</tr>
						</thead>
						<tbody>
							{apps.map((a) => {
								const last = a.tokens
									.map((t) => t.lastUsedAt)
									.filter(Boolean)
									.sort()
									.pop() as string | undefined;
								return (
									<tr key={a.app.id}>
										<td>
											<div>
												{a.app.name}
												{a.app.official ? ' ✓' : ''}
											</div>
											{a.app.description && (
												<div class={devStyles.muted}>
													{a.app.description}
												</div>
											)}
										</td>
										<td class={devStyles.muted}>
											{a.tokens.map((t) => t.name).join(', ')}
										</td>
										<td class={devStyles.muted}>{when(last ?? null)}</td>
										<td>
											<Button
												size="sm"
												variant="danger"
												onClick={() => setDisconnecting(a)}
											>
												Disconnect
											</Button>
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}
			<ConfirmDialog
				isOpen={!!disconnecting}
				onClose={() => setDisconnecting(null)}
				onConfirm={disconnect}
				loading={busy}
				title="Disconnect app?"
				message={`"${disconnecting?.app.name ?? ''}" is signed out on every paired device. Pair it again at /link to reconnect.`}
				confirmLabel="Disconnect"
				variant="danger"
			/>
		</section>
	);
}

/* ── Admin ────────────────────────────────────────────────── */

function AdminSection() {
	const [policy, setPolicy] = useState<DeveloperPolicy>(DEFAULT_DEVELOPER_POLICY);
	const [policyError, setPolicyError] = useState(false);
	const [apps, setApps] = useState<Loadable<ApiAppDto>>(undefined);
	const [tokens, setTokens] = useState<Loadable<ApiTokenDto>>(undefined);
	const [editing, setEditing] = useState<ApiAppDto | 'new' | null>(null);
	const [deleting, setDeleting] = useState<ApiAppDto | null>(null);
	const [revoking, setRevoking] = useState<ApiTokenDto | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(() => {
		setPolicyError(false);
		developerService
			.getPolicy()
			.then(setPolicy)
			.catch(() => setPolicyError(true));
		developerService
			.listApps()
			.then(setApps)
			.catch(() => setApps(null));
		developerService
			.listAllTokens()
			.then(setTokens)
			.catch(() => setTokens(null));
	}, []);
	useEffect(load, [load]);

	const savePolicy = async (next: DeveloperPolicy) => {
		const prev = policy;
		setPolicy(next);
		try {
			setPolicy(await developerService.setPolicy(next));
			notifySuccess('API policy saved');
		} catch (e) {
			// Roll the control back so it shows what the server actually has.
			setPolicy(prev);
			notifyError(errMsg(e, 'Could not save the policy'));
		}
	};

	const revokeToken = async () => {
		const t = revoking;
		if (!t) return;
		setBusy(true);
		try {
			await developerService.adminRevokeToken(t.id);
			notifySuccess(`Revoked "${t.name}"`);
			load();
		} catch (e) {
			notifyError(errMsg(e, 'Could not revoke the token'));
		} finally {
			setBusy(false);
			setRevoking(null);
		}
	};

	const toggleRow = (label: string, desc: string, key: 'allowPersonalTokens' | 'allowApps') => (
		<div class={styles.settingRow}>
			<div class={styles.settingInfo}>
				<span class={styles.settingLabel}>{label}</span>
				<span class={styles.settingDescription}>{desc}</span>
			</div>
			<Switch
				checked={policy[key]}
				onChange={(checked) => savePolicy({ ...policy, [key]: checked })}
				ariaLabel={label}
			/>
		</div>
	);

	return (
		<>
			<section class={devStyles.section}>
				<h3 class={styles.sectionTitle}>API Policy (admin)</h3>
				{policyError && (
					<div class={devStyles.inlineError} role="alert">
						<span class={devStyles.errorText}>
							Could not load the current policy. The values below are defaults.
						</span>
						<Button size="sm" variant="secondary" onClick={load}>
							Retry
						</Button>
					</div>
				)}
				{toggleRow(
					'Allow personal tokens',
					'Members can make their own API tokens. Off = every personal token stops working.',
					'allowPersonalTokens',
				)}
				{toggleRow(
					'Allow registered apps',
					'Members can pair registered apps. Off = every app token stops working.',
					'allowApps',
				)}
				<div class={styles.settingRow}>
					<div class={styles.settingInfo}>
						<span class={styles.settingLabel}>Maximum token lifetime</span>
						<span class={styles.settingDescription}>
							Caps the expiry of new personal and app tokens.
						</span>
					</div>
					<Select
						value={policy.maxTokenDays}
						options={MAX_TOKEN_DAY_OPTIONS}
						onChange={(d) => savePolicy({ ...policy, maxTokenDays: d })}
						aria-label="Maximum token lifetime"
						menuAlign="end"
					/>
				</div>
			</section>

			<section class={devStyles.section}>
				<div class={devStyles.sectionHead}>
					<h3 class={styles.sectionTitle}>Registered Apps (admin)</h3>
					<Button size="sm" onClick={() => setEditing('new')}>
						Register app
					</Button>
				</div>
				<p class={devStyles.lede}>
					Official or shared apps that members pair with a code. Give the app developer
					its client id.
				</p>
				{!apps || apps.length === 0 ? (
					<ListState
						items={apps}
						empty="No registered apps."
						what="registered apps"
						onRetry={load}
					/>
				) : (
					<div class={devStyles.tableWrap}>
						<table class={devStyles.table}>
							<thead>
								<tr>
									<th>App</th>
									<th>Client id</th>
									<th>Allowed scopes</th>
									<th>Tokens</th>
									<th />
								</tr>
							</thead>
							<tbody>
								{apps.map((a) => (
									<tr key={a.id}>
										<td>
											<div>
												{a.name}
												{a.official ? ' ✓' : ''}
												{!a.enabled && (
													<span class={devStyles.muted}> (disabled)</span>
												)}
											</div>
											{a.description && (
												<div class={devStyles.muted}>{a.description}</div>
											)}
										</td>
										<td>
											<span class={devStyles.mono}>{a.clientId}</span>{' '}
											<CopyButton text={a.clientId} title="Copy client id" />
										</td>
										<td>
											<ScopeChips scopes={a.allowedScopes} />
										</td>
										<td class={devStyles.muted}>{a.tokenCount ?? 0}</td>
										<td>
											<Button
												size="sm"
												variant="ghost"
												onClick={() => setEditing(a)}
											>
												Edit
											</Button>
											<Button
												size="sm"
												variant="ghost"
												onClick={() => setDeleting(a)}
											>
												Delete
											</Button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section class={devStyles.section}>
				<h3 class={styles.sectionTitle}>All Tokens (admin)</h3>
				<TokenTable tokens={tokens} showUser onRevoke={setRevoking} onRetry={load} />
			</section>

			{editing && (
				<AppModal
					app={editing === 'new' ? null : editing}
					onClose={() => setEditing(null)}
					onSaved={load}
				/>
			)}
			<ConfirmDialog
				isOpen={!!deleting}
				onClose={() => setDeleting(null)}
				onConfirm={async () => {
					if (!deleting) return;
					try {
						await developerService.deleteApp(deleting.id);
						notifySuccess(`Deleted ${deleting.name}`);
						load();
					} catch (e) {
						notifyError(errMsg(e, 'Could not delete the app'));
					}
					setDeleting(null);
				}}
				title="Delete app?"
				message={`Every token issued to "${deleting?.name ?? ''}" is revoked, on every device.`}
				confirmLabel="Delete"
				variant="danger"
			/>
			<ConfirmDialog
				isOpen={!!revoking}
				onClose={() => setRevoking(null)}
				onConfirm={revokeToken}
				loading={busy}
				title="Revoke token?"
				message={`Apps using "${revoking?.name ?? ''}" (${revoking?.user?.displayName || revoking?.user?.username || 'member'}) stop working at once. This cannot be undone.`}
				confirmLabel="Revoke"
				variant="danger"
			/>
		</>
	);
}

const APP_SCOPES = scopesForRole('admin', { app: true });

function AppModal({
	app,
	onClose,
	onSaved,
}: {
	app: ApiAppDto | null;
	onClose: () => void;
	onSaved: () => void;
}) {
	const [name, setName] = useState(app?.name ?? '');
	const [description, setDescription] = useState(app?.description ?? '');
	const [homepageUrl, setHomepageUrl] = useState(app?.homepageUrl ?? '');
	const [iconUrl, setIconUrl] = useState(app?.iconUrl ?? '');
	const [scopes, setScopes] = useState<ApiScope[]>(
		app?.allowedScopes ?? SCOPE_PRESETS[0]!.scopes,
	);
	const [official, setOfficial] = useState(app?.official ?? false);
	const [enabled, setEnabled] = useState(app?.enabled ?? true);
	const [busy, setBusy] = useState(false);
	const [created, setCreated] = useState<ApiAppDto | null>(null);

	const submit = async () => {
		setBusy(true);
		const body = {
			name,
			description,
			homepageUrl,
			iconUrl,
			allowedScopes: scopes,
			official,
			enabled,
		};
		try {
			if (app) {
				await developerService.updateApp(app.id, body);
				notifySuccess('App saved');
				onSaved();
				onClose();
			} else {
				setCreated(await developerService.createApp(body));
				onSaved();
			}
		} catch (e) {
			notifyError(errMsg(e, 'Could not save the app'));
		} finally {
			setBusy(false);
		}
	};

	if (created) {
		return (
			<Modal isOpen onClose={onClose} title="App registered" size="md">
				<div class={devStyles.form}>
					<p class={devStyles.lede}>
						Give this client id to the app. It is public (not a secret) and starts
						device pairing.
					</p>
					<div class={devStyles.secretBox}>
						<code class={devStyles.mono}>{created.clientId}</code>
						<CopyButton text={created.clientId} title="Copy client id" />
					</div>
					<div class={devStyles.formActions}>
						<Button onClick={onClose}>Done</Button>
					</div>
				</div>
			</Modal>
		);
	}

	const text = (
		label: string,
		value: string,
		set: (v: string) => void,
		placeholder?: string,
		optional = false,
	) => (
		<label class={devStyles.field}>
			<span>
				{label}
				{optional && <span class={devStyles.optional}> (optional)</span>}
			</span>
			<input
				type="text"
				value={value}
				placeholder={placeholder}
				onInput={(e) => set((e.target as HTMLInputElement).value)}
			/>
		</label>
	);

	return (
		<Modal isOpen onClose={onClose} title={app ? `Edit ${app.name}` : 'Register app'} size="md">
			<div class={devStyles.form}>
				{text('Name', name, setName, 'e.g. Mu for Roku')}
				{text('Description', description, setDescription, undefined, true)}
				{text('Homepage URL', homepageUrl, setHomepageUrl, 'https://…', true)}
				{text('Icon URL', iconUrl, setIconUrl, 'https://…', true)}
				<div class={devStyles.field}>
					<span>Allowed scopes</span>
					<ScopePicker value={scopes} onChange={setScopes} allowed={APP_SCOPES} />
				</div>
				<label class={devStyles.check}>
					<input
						type="checkbox"
						checked={official}
						onChange={(e) => setOfficial((e.target as HTMLInputElement).checked)}
					/>
					Official app (shown with a check mark)
				</label>
				<label class={devStyles.check}>
					<input
						type="checkbox"
						checked={enabled}
						onChange={(e) => setEnabled((e.target as HTMLInputElement).checked)}
					/>
					Enabled (off = its tokens stop working)
				</label>
				<div class={devStyles.formActions}>
					<Button variant="ghost" onClick={onClose}>
						Cancel
					</Button>
					<Button
						onClick={submit}
						loading={busy}
						disabled={!name.trim() || scopes.length === 0}
					>
						{app ? 'Save' : 'Register'}
					</Button>
				</div>
			</div>
		</Modal>
	);
}

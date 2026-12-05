'use client';
import { FriendInvitePicker } from "@/components/FriendInvitePicker";
import { useT } from "@/i18n";
import { publicAppOrigin } from "@/lib/native/platform";
// Shared notebooks in Notes: the "Shared" section of the library, the share
// dialog, and the row in the editor header showing who has the notebook open.
// The notebook itself opens in the same editor as any other notebook.
import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, Eye, Folder, Loader2, MoreHorizontal, Settings2, Users } from 'lucide-react';
import { NotesPaneModal as Modal } from '@/components/workspace/StudyWorkspace';
import { COVER_COLORS } from '@/lib/notes/media';
import type { Notebook } from '@/lib/notes/types';
import { sharedCoverImage, type GroupMate, type SharedMember } from '@/lib/notes/sharedApi';
import type { SharedNotebooks } from '@/lib/notes/useSharedNotebooks';
import { memberCount, sharedCopy } from '@/lib/notes/sharedCopy';
import { notesCopy } from '@/lib/notes/copy';
import { IconButton } from './NotebookEditor';
import { PageThumbnail } from './PageSurface';
import { CoverPhoto } from './CoverPhoto';
import s from './notes.module.css';
import x from './sharedNotes.module.css';

type Language = 'ar' | 'en';
type Role = 'editor' | 'viewer';

const avatarColor = (id: string) => COVER_COLORS[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % COVER_COLORS.length];
const initial = (name: string) => [...name.trim()][0]?.toLocaleUpperCase() ?? '·';
const Avatar = ({ id, name }: { id: string; name: string }) => <span className={x.avatar} style={{ '--avatar': avatarColor(id) } as React.CSSProperties} aria-hidden="true">{initial(name)}</span>;

function RoleChoice({ value, onChange, language, label }: { value: Role; onChange: (role: Role) => void; language: Language; label: string }) {
  const t = sharedCopy(language);
  return <div className={x.roles} role="group" aria-label={label}>
    {(['editor', 'viewer'] as const).map(role => <button key={role} type="button" aria-pressed={value === role} onClick={() => onChange(role)}>{role === 'editor' ? t.roleEditor : t.roleViewer}</button>)}
  </div>;
}

export function SharedLibrary({ shared, scope, language, folderId, search, sort, onFolder, onOpen, onOptions, onSettings }: {
  shared: SharedNotebooks; scope: string; language: Language; folderId: string | null;
  search: string; sort: string;
  onFolder: (id: string | null) => void; onOpen: (id: string) => void; onOptions: (id: string) => void; onSettings: (id: string) => void;
}) {
  const t = sharedCopy(language);
  const notes = notesCopy(language);
  const folder = shared.list.find(item => item.id === folderId);
  const query = search.trim().toLocaleLowerCase(language);
  const items = shared.list.filter(item => (item.parentId ?? null) === (folder?.id ?? null) && item.title.toLocaleLowerCase(language).includes(query))
    .sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title, language) : b.updatedAt - a.updatedAt);
  const folders = items.filter(item => item.kind === 'folder');
  return <>
    {folder && <nav className={s.sharedFolderTrail} aria-label={notes.folders}>
      <button type="button" onClick={() => onFolder(folder.parentId ?? null)} aria-label={notes.backLibrary}><ArrowLeft size={18} /></button>
      <strong>{folder.title}</strong>
    </nav>}
    {!!folders.length && <section className={s.folderGrid} aria-label={notes.folders}>{folders.map(item =>
      <article key={item.id} className={s.courseCard} data-kind="personal" data-shared-folder={item.id}
        onClick={event => { if (!(event.target as Element).closest('button')) onFolder(item.id); }}
        style={{ '--folder-accent': COVER_COLORS[0] } as React.CSSProperties}>
        <div className={s.courseCardTop}>
          <span className={s.courseCardIcon}><Folder size={20} /></span>
          <div className={s.cardActions}><IconButton icon={MoreHorizontal} label={`${t.folderOptions}: ${item.title}`} onClick={() => onOptions(item.id)} /></div>
        </div>
        <button type="button" className={s.courseCardOpen} onClick={() => onFolder(item.id)}><strong>{item.title}</strong><span>{memberCount(item.memberCount, language)}</span></button>
      </article>
    )}</section>}
    {!items.length && <div className={s.emptyState}><h2>{query ? notes.noResults : folder ? t.emptyFolder : t.emptyShared}</h2>
      {!query && (!folder || folder.role !== 'viewer') && <p>{folder ? t.emptyFolderHint : t.emptySharedHint}</p>}</div>}
    <section className={s.notebookGrid} aria-label={t.shared}>{items.filter(item => item.kind !== 'folder').map(item => {
    const note = shared.notebook(item.id) ?? shared.covers.get(item.id);
    const cover = note?.cover ?? 'linen';
    const image = sharedCoverImage(item);
    return <article key={item.id} className={s.notebookCard} data-shared-notebook={item.id}>
      <button className={`${s.cover} ${item.coverImage ? s.customCover : cover === 'none' && note ? s.coverPreview : s[cover === 'none' ? 'linen' : cover]}`} style={{ '--cover': note?.color ?? COVER_COLORS[0] } as React.CSSProperties} onClick={() => onOpen(item.id)} aria-label={item.title}>
        {image ? <CoverPhoto scope={scope} cover={image} sharedId={item.id} loadShared={shared.loadCover} lazy /> : cover === 'none' && note ? <PageThumbnail scope={scope} page={note.pages[0]} previewWidth={260} /> : <><div className={s.coverBinding} /><div className={s.coverLabel}><span>Haven Notes</span><strong>{item.title}</strong><i /></div><span className={s.coverFoot}>{t.shared}</span></>}
        <span className={x.sharedMark} aria-hidden="true"><Users size={15} /></span>
      </button>
      <div className={s.notebookMeta}><div><button onClick={() => onOpen(item.id)}><strong>{item.title}</strong></button>
        <span className={x.cardMeta}><span>{item.role === 'owner' ? t.youOwn : t.sharedBy.replace('{name}', item.ownerName)}</span><i />{memberCount(item.memberCount, language)}{item.role === 'viewer' && <><i /><span className={x.badge}><Eye size={12} />{t.viewOnly}</span></>}</span></div>
        <div className={s.cardActions}>{shared.foldersAvailable && item.role !== 'viewer' && <IconButton icon={Settings2} label={notes.notebookSettings} onClick={() => onSettings(item.id)} />}
          <IconButton icon={MoreHorizontal} label={`${t.options}: ${item.title}`} onClick={() => onOptions(item.id)} /></div>
      </div>
    </article>;
  })}</section></>;
}

/** Who has the notebook open, and the way into the share dialog. Shown in the editor header. */
export function SharedPresence({ shared, id, language, onOpen }: { shared: SharedNotebooks; id: string; language: Language; onOpen: () => void }) {
  const t = sharedCopy(language);
  const session = shared.session(id);
  const members = shared.members(id);
  const here = members.filter(member => session?.present.includes(member.userId));
  const label = `${t.members}: ${members.map(member => member.isMe ? t.you : member.name).join('، ')}`;
  return <button type="button" className={x.presenceButton} onClick={onOpen} aria-label={label} title={here.length ? `${t.hereNow}: ${here.map(member => member.isMe ? t.you : member.name).join('، ')}` : t.members} data-shared-presence>
    <span className={x.presence}>{(here.length ? here : members).slice(0, 4).map(member => <Avatar key={member.userId} id={member.userId} name={member.name} />)}</span>
    {!members.length && <Users size={16} />}
    {session?.role === 'viewer' && <span className={x.badge}><Eye size={12} />{t.viewOnly}</span>}
  </button>;
}

export function ShareDialog({ open, onClose, note, shared, language, modalTone, displayName, onShared, onSaveCopy, onGone }: {
  open: boolean; onClose: () => void; note: Notebook | null; shared: SharedNotebooks; language: Language; modalTone?: 'black' | 'notes';
  displayName: string; onShared: (note: Notebook) => void; onSaveCopy: (note: Notebook) => void; onGone: (id: string) => void;
}) {
  const t = sharedCopy(language);
  const { t: appText } = useT();
  const id = note?.id ?? '';
  const isShared = !!note && shared.has(id);
  const role = isShared ? shared.role(id) : undefined;
  const owner = role === 'owner';
  const entry = shared.list.find(item => item.id === id);
  const membershipId = entry?.accessId ?? id;
  const folder = entry?.kind === 'folder';
  const hasChildren = folder && shared.list.some(item => item.parentId === id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [members, setMembers] = useState<SharedMember[]>([]);
  const [mates, setMates] = useState<GroupMate[] | null>(null);
  const [inviteRole, setInviteRole] = useState<Role>('editor');
  const [mateRole, setMateRole] = useState<Role>('editor');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => { if (open) { setError(''); setNotice(''); setConfirming(false); } }, [open, id]);
  useEffect(() => {
    if (!open || !isShared) return;
    let alive = true;
    shared.directory.members(membershipId).then(list => { if (alive) setMembers(list); }, () => { if (alive) setError(t.failed); });
    if (owner && id === membershipId) shared.directory.groupMates(id).then(list => { if (alive) setMates(list); }, () => { if (alive) setMates([]); });
    return () => { alive = false; };
  }, [open, isShared, owner, id, membershipId, shared.directory, version, t.failed]);
  useEffect(() => {
    if (!open || !owner || id !== membershipId) return;
    let alive = true;
    setLink('');
    shared.directory.invite(id, inviteRole).then(token => { if (alive) setLink(`${publicAppOrigin()}/notes-join/?code=${token}`); }, () => { if (alive) setError(t.failed); });
    return () => { alive = false; };
  }, [open, owner, id, membershipId, inviteRole, shared.directory, t.failed]);

  const act = async (run: () => Promise<unknown>, after?: () => void) => {
    setBusy(true); setError('');
    try { await run(); after?.(); setVersion(n => n + 1); await shared.refresh(); }
    catch { setError(t.failed); }
    finally { setBusy(false); }
  };
  const copyLink = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { /* The link stays visible to copy by hand. */ }
  };
  const session = shared.session(id);
  const current = shared.notebook(id) ?? note;

  return <Modal tone={modalTone} open={open && !!note} onClose={onClose} title={folder ? t.folderOptions : isShared ? t.options : t.shareTitle}>{() => <div className={s.form} data-share-dialog>
    {!isShared ? <>
      <p className={x.intro}>{t.shareIntro}</p>
      {error && <p className={x.error} role="alert">{error}</p>}
      <div className={s.dialogActions}><button type="button" onClick={onClose}>{t.cancel}</button>
        <button type="button" className={s.primaryButton} disabled={busy} onClick={() => note && void act(() => shared.share(note, displayName), () => onShared(note))}>{busy ? <><Loader2 size={16} className={s.spinner} />{t.sharing}</> : t.shareStart}</button></div>
    </> : <>
      {owner && id === membershipId && <section className={x.section}><h3>{t.inviteTitle}</h3>
        <div className={x.roleLine}><span>{t.inviteRole}</span><RoleChoice value={inviteRole} onChange={setInviteRole} language={language} label={t.inviteRole} /></div>
        <div className={x.linkRow}><input readOnly value={link} dir="ltr" aria-label={t.inviteTitle} onFocus={event => event.currentTarget.select()} />
          <button type="button" className={s.primaryButton} disabled={!link} onClick={() => void copyLink()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? t.copied : t.copyLink}</button></div>
      </section>}
      {owner && id === membershipId && <section className={x.section}>
        <div className={x.roleLine}><h3>{appText("friendInvite_role")}</h3><RoleChoice value={mateRole} onChange={setMateRole} language={language} label={appText("friendInvite_role")} /></div>
        {open && <FriendInvitePicker key={id} action="add" loadFriends={shared.directory.friends} exclude={members.map(member => member.userId)}
          disabled={busy} onChoose={async userId => {
            setBusy(true);
            try {
              await shared.directory.addFriend(id, userId, mateRole);
              setVersion(n => n + 1);
              await shared.refresh();
            } finally { setBusy(false); }
          }} />}
        <h3>{t.fromGroups}</h3>
        {mates && !mates.length && <p className={x.status}>{t.noMates}</p>}
        {!!mates?.length && <div className={x.people}>{mates.map(mate => <div key={mate.userId} className={x.person}><Avatar id={mate.userId} name={mate.name} /><span className={x.personText}><strong>{mate.name}</strong><small>{mate.groupName}</small></span>
          <span className={x.personActions}><button type="button" className={x.textButton} disabled={busy} onClick={() => void act(() => shared.directory.addMember(id, mate.userId, mateRole))}>{t.addMember}</button></span></div>)}</div>}
      </section>}
      <section className={x.section}><h3>{t.members}</h3>
        <div className={x.people}>{members.map(member => <div key={member.userId} className={x.person} data-member={member.userId}><Avatar id={member.userId} name={member.name} />
          <span className={x.personText}><strong>{member.isMe ? `${member.name} · ${t.you}` : member.name}</strong><small>{session?.present.includes(member.userId) ? t.hereNow : member.role === 'owner' ? t.roleOwner : member.role === 'editor' ? t.roleEditor : t.roleViewer}</small></span>
          {owner && id === membershipId && member.role !== 'owner' && <span className={x.personActions}><RoleChoice value={member.role as Role} onChange={next => void act(() => shared.directory.setRole(id, member.userId, next))} language={language} label={`${t.members}: ${member.name}`} />
            <button type="button" className={`${x.textButton} ${x.textDanger}`} disabled={busy} onClick={() => void act(() => shared.directory.removeMember(id, member.userId))}>{t.remove}</button></span>}
        </div>)}</div>
      </section>
      {session?.full && <p className={x.status} role="status">{t.storageFull}</p>}
      {notice && <p className={x.status} role="status">{notice}</p>}
      {error && <p className={x.error} role="alert">{error}</p>}
      <div className={s.manageActions}>
        {current && !folder && <button type="button" disabled={busy} onClick={() => void act(async () => {
          const coverImage = entry ? sharedCoverImage(entry) : undefined;
          if (coverImage?.assetId && !await shared.loadCover(id, coverImage.assetId)) throw Error('shared_asset_unavailable');
          onSaveCopy({ ...current, coverImage });
          setNotice(t.copySaved);
        })}><Copy size={16} />{t.saveCopy}</button>}
        {hasChildren && owner && <p className={s.formHint}>{t.folderNotEmpty}</p>}
        {owner ? !confirming
          ? <button type="button" className={s.danger} disabled={hasChildren} onClick={() => setConfirming(true)}>{folder ? t.folderDelete : t.deleteShared}</button>
          : <div className={x.section}><p className={x.intro}>{folder ? t.folderDeleteConfirm : t.deleteConfirm}</p><div className={s.dialogActions}><button type="button" onClick={() => setConfirming(false)}>{t.cancel}</button><button type="button" className={s.dangerButton} disabled={busy || hasChildren} onClick={() => void act(() => shared.remove(id), () => { onGone(id); onClose(); })}>{t.confirm}</button></div></div>
          : membershipId === id && <button type="button" className={s.danger} disabled={busy} onClick={() => void act(() => shared.leave(id), () => { onGone(id); onClose(); })}>{folder ? t.folderLeave : t.leave}</button>}
      </div>
    </>}
  </div>}</Modal>;
}

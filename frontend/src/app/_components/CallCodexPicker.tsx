'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

type Choice = { id: string; name: string };
export type CallCodexSelection = { project: Choice; chat?: Choice };

export function CallCodexPicker({ selection, onSelect }: {
  selection: CallCodexSelection | null;
  onSelect: (value: CallCodexSelection | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Choice[]>([]);
  const [chats, setChats] = useState<Choice[]>([]);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const projectId = selection?.project.id;

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setError('');
    if (projectId) setChats([]);
    invoke<Choice[]>('call_codex_list', { projectId: projectId ?? null }).then(items => {
      if (current) (projectId ? setChats : setProjects)(items);
    }).catch(() => {
      if (current) setError('Couldn’t load local Codex ' + (projectId ? 'chats.' : 'projects. Check that Codex is installed.'));
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, projectId, retry]);

  return <div className="mt-2 space-y-2 border-t pt-2">
    {!open && !selection ? <button type="button" className="underline" onClick={() => setOpen(true)}>Choose a Codex project</button> : <>
      <p>For this call, Codex uses the live question, recent captions, and matching excerpts. Its configured model provider may process them online.</p>
      <label className="block">Codex project
        <select className="block max-w-full" value={projectId ?? ''} onChange={event => {
          const project = projects.find(item => item.id === event.target.value);
          setChats([]);
          onSelect(project ? { project } : null);
          setOpen(true);
        }}>
          <option value="">Off</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </label>
      {selection && <label className="block">Chat
        <select className="block max-w-full" value={selection.chat?.id ?? ''} onChange={event =>
          onSelect({ project: selection.project, chat: chats.find(item => item.id === event.target.value) })}>
          <option value="">Project files only</option>
          {chats.map(chat => <option key={chat.id} value={chat.id}>{chat.name}</option>)}
        </select>
      </label>}
      {loading && <p role="status">Loading {projectId ? 'chats' : 'projects'}…</p>}
      {!loading && !error && !projectId && !projects.length && <p>No local Codex projects found.</p>}
      {error && <p role="status">{error} <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button></p>}
    </>}
  </div>;
}

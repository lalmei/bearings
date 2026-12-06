'use client';

import { Keyboard } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

export function QuickShow() {
  const [draft, setDraft] = useState('');
  const [showLarge, setShowLarge] = useState(false);
  const edit = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);

  function toggleDisplay() {
    setShowLarge(!showLarge);
    requestAnimationFrame(() => {
      if (showLarge) edit.current?.focus();
      else editButton.current?.focus();
    });
  }

  return (
    <Dialog onOpenChange={open => {
      if (!open) {
        setDraft('');
        setShowLarge(false);
      }
    }}>
      <DialogTrigger asChild><Button type="button" variant="outline"><Keyboard aria-hidden="true" />Type to speak</Button></DialogTrigger>
      <DialogContent className={showLarge ? 'bearings-quick-show expanded' : 'bearings-quick-show'} aria-describedby={undefined}>
        <DialogTitle>{showLarge ? 'Quick Show' : 'Type to speak'}</DialogTitle>
        {showLarge ? <p className="bearings-quick-message">{draft.trim()}</p> : (
          <label className="grid gap-2">
            Your reply
            <textarea ref={edit} rows={3} maxLength={300} value={draft}
              className="rounded-md border bg-background p-2 text-foreground"
              onChange={event => setDraft(event.target.value)} />
          </label>
        )}
        <DialogFooter>
          <Button ref={editButton} type="button" onClick={toggleDisplay} disabled={!draft.trim()}>
            {showLarge ? 'Edit reply' : 'Show large'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

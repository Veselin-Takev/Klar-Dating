import { useEffect, useRef, useState } from 'react';
import { beantworteGate, gateStatus, type GateAntwort, type GateZustand } from './klar';

type State = { key: string; status: GateZustand | 'lade' | 'fehler'; data: GateAntwort | null; error: string | null };

export function useChatGate(chatId: string | undefined, uid: string | undefined) {
  const key = JSON.stringify([chatId, uid]);
  const [state, setState] = useState<State>({ key, status: 'lade', data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    if (!chatId || !uid) {
      return;
    }
    let active = true;
    const controller = new AbortController();
    gateStatus(chatId, controller.signal).then(data => {
      if (active && generation.current === current) setState({ key, status: data.zustand, data, error: null });
    }).catch(() => {
      if (active && generation.current === current) setState(previous => ({
        key,
        status: previous.key === key && previous.data ? previous.status : 'fehler',
        data: previous.key === key ? previous.data : null,
        error: 'Der Gesprächsstatus konnte nicht geladen werden. Bitte erneut prüfen.',
      }));
    });
    return () => { active = false; controller.abort(); };
  }, [chatId, uid, key, attempt]);

  // The previous chat's open state is never reused, even before effect cleanup.
  const visible: State = !chatId || !uid
    ? { key, status: 'fehler', data: null, error: 'Das Gespräch konnte nicht bestätigt werden.' }
    : state.key === key
      ? state
      : { key, status: 'lade', data: null, error: null };
  const submitting = submittingKey === key;

  const answer = async (text: string): Promise<boolean> => {
    if (!chatId || !uid || visible.status !== 'du_bist_dran' || submitting || !text.trim()) return false;
    const current = generation.current;
    setSubmittingKey(key);
    setState(previous => ({ ...previous, error: null }));
    try {
      const data = await beantworteGate(chatId, text);
      if (current !== generation.current) return false;
      setState({ key, status: data.zustand, data, error: null });
      return true;
    } catch {
      if (current === generation.current) setState(previous => ({ ...previous,
        error: 'Die Antwort konnte nicht gespeichert werden. Bitte erneut versuchen.' }));
      return false;
    } finally {
      if (current === generation.current) setSubmittingKey(currentKey => (currentKey === key ? null : currentKey));
    }
  };

  const refresh = () => {
    setState(previous => (previous.key === key ? { ...previous, error: null } : previous));
    setAttempt(value => value + 1);
  };

  return { ...visible, submitting, answer, refresh };
}

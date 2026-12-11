"use client";

import { useEffect, useId, useRef, useState, type FormEventHandler, type ReactNode } from "react";
import styles from "./MediaV3.module.css";

export function MediaV3Modal({ title, children, onClose, onSubmit, actions, cancelLabel = "取消", wide, busy, dirty }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  actions?: ReactNode;
  cancelLabel?: string;
  wide?: boolean;
  busy?: boolean;
  dirty?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [discard, setDiscard] = useState(false);
  const keepEditing = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => { if (discard) keepEditing.current?.focus(); }, [discard]);

  function requestClose() {
    if (busy) return;
    if (discard) setDiscard(false);
    else if (dirty) setDiscard(true);
    else onClose();
  }

  return <dialog ref={dialog} className={`${styles.dialog} ${wide ? styles.wide : ""}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); requestClose(); }}>
    <header className={styles.modalHeader}>
      <h2 id={titleId}>{title}</h2>
      <button className={styles.close} type="button" aria-label="关闭" disabled={busy} onClick={requestClose}>×</button>
    </header>
    <form className={styles.modalForm} onSubmit={(event) => {
      if (busy || discard || !onSubmit) event.preventDefault();
      else onSubmit(event);
    }}>
      <div className={styles.modalBody} inert={discard}>{children}</div>
      {discard ? <div className={styles.footer}>
        <p role="status">有未保存的修改，确认放弃吗？</p>
        <button ref={keepEditing} type="button" onClick={() => setDiscard(false)}>继续编辑</button>
        <button type="button" className={styles.primary} onClick={onClose}>放弃修改</button>
      </div> : <div className={styles.footer}>
        <button type="button" disabled={busy} onClick={requestClose}>{cancelLabel}</button>
        {actions}
      </div>}
    </form>
  </dialog>;
}

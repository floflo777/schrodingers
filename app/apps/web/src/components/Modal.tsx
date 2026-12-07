"use client";
import { forwardRef, useId, useImperativeHandle, useRef, type ReactNode } from "react";

export interface ModalHandle { open(): void; close(): void }

/** native <dialog>: focus trap, Escape and backdrop come from the browser */
export const Modal = forwardRef<ModalHandle, { title: string; children: ReactNode; className?: string }>(function Modal({ title, children, className = "modal" }, ref) {
  const el = useRef<HTMLDialogElement>(null);
  const id = useId();
  useImperativeHandle(ref, () => ({ open: () => el.current?.showModal(), close: () => el.current?.close() }), []);
  return (
    <dialog ref={el} className={className} aria-labelledby={id}
      onClick={(e) => { if (e.target === el.current) el.current?.close(); }}>
      <div className="modal-inner">
        <div className="modal-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn sm plain" aria-label="Close" onClick={() => el.current?.close()}>✕</button>
        </div>
        {children}
      </div>
    </dialog>
  );
});

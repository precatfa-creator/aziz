/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The letterhead every printed page starts with: logo, title, who and when.
 */

import React from 'react';

export const PrintHeader: React.FC<{
  ar: boolean;
  title: string;
  owner?: string;
  /** Extra lines under the issue date. */
  meta?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ ar, title, owner, meta, children }) => (
  <header className="flex items-start justify-between gap-4 border-b-2 border-slate-800 pb-3 mb-4">
    <div className="flex items-start gap-3 min-w-0">
      <img src="/logo-mark.png" alt="" width={52} height={52} className="shrink-0 object-contain" />
      <div className="min-w-0">
        <h1 className="text-lg font-black leading-tight">{title}</h1>
        {children}
      </div>
    </div>
    <div className="text-[10px] text-end text-slate-600 leading-relaxed shrink-0">
      <p className="font-black text-sm text-slate-900">{ar ? 'عزيز' : 'Aziz'}</p>
      {owner && <p>{owner}</p>}
      <p>
        {ar ? 'تاريخ الإصدار: ' : 'Issued: '}
        <span dir="ltr">{new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
      </p>
      {meta}
    </div>
  </header>
);

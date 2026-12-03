import { useMemo } from 'react';
import type { BuildingProject } from '../../model/types';
import type { SheetInfo } from '../../export/sheet';
import { PaperPages } from './drawn/PaperPages';
import { structuralPages } from './drawn/structural';
import { Spinner } from '../ui';

/** Structural drawings as printed: foundation, framing, roof loads, schedules, details, design basis. */
export function StructuralSheet({ model, paperInfo }: { model: BuildingProject; paperInfo?: SheetInfo | null }) {
  const pages = useMemo(() => structuralPages(model), [model]);
  if (!paperInfo)
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-5 w-5 text-ink-3" />
      </div>
    );
  return <PaperPages pages={pages} info={paperInfo} />;
}

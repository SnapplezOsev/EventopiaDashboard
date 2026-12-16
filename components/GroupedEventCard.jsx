'use client';
import { memo, useRef, useState, useEffect } from 'react';
import { getStatusBadgeStyle, getWarehouseStatusInfo, formatEventTimeBadge, formatFullDateRange, isMultiDayRange, isFunctionCompleted, shortenLeverans } from '@/lib/statusUtils';

function areGroupedPropsEqual(prevProps, nextProps) {
  if (prevProps.onFunctionClick !== nextProps.onFunctionClick) return false;
  const pg = prevProps.group;
  const ng = nextProps.group;
  if (!pg || !ng) return pg === ng;

  const prevNow = prevProps.nowMs ?? undefined;
  const nextNow = nextProps.nowMs ?? undefined;

  const pFuncs = pg.functions || [];
  const nFuncs = ng.functions || [];
  if (pFuncs.length !== nFuncs.length) return false;

  for (let i = 0; i < pFuncs.length; i++) {
    if (isFunctionCompleted(pFuncs[i], prevNow) !== isFunctionCompleted(nFuncs[i], nextNow)) {
      return false;
    }
  }

  if (pg === ng) return true;

  if (pg.groupId !== ng.groupId) return false;
  if (pg.groupName !== ng.groupName) return false;
  if (pg.projectId !== ng.projectId) return false;
  if (pg.projectName !== ng.projectName) return false;
  if (pg.customerName !== ng.customerName) return false;
  if (pg.projectColor !== ng.projectColor) return false;

  for (let i = 0; i < pFuncs.length; i++) {
    const pf = pFuncs[i];
    const nf = nFuncs[i];
    if (
      pf.id !== nf.id ||
      pf.name !== nf.name ||
      pf.planperiod_start !== nf.planperiod_start ||
      pf.planperiod_end !== nf.planperiod_end ||
      pf.statusName !== nf.statusName ||
      pf.warehouseStatus !== nf.warehouseStatus ||
      pf.amount !== nf.amount
    ) {
      return false;
    }
    const pCrew = pf.assignedCrew || [];
    const nCrew = nf.assignedCrew || [];
    if (pCrew.length !== nCrew.length) return false;
    for (let c = 0; c < pCrew.length; c++) {
      if (
        pCrew[c].projectCrewId !== nCrew[c].projectCrewId ||
        pCrew[c].crewId !== nCrew[c].crewId ||
        pCrew[c].name !== nCrew[c].name
      ) {
        return false;
      }
    }
  }

  return true;
}

function GroupedEventCard({ group, onFunctionClick, nowMs }) {
  const isFirstMountRef = useRef(true);
  const prevGroupRef = useRef(group);
  const [justUpdated, setJustUpdated] = useState(false);

  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      prevGroupRef.current = group;
      return;
    }

    const prev = prevGroupRef.current;
    const funcsChanged = JSON.stringify(prev?.functions?.map(f => ({ c: f.assignedCrew, s: f.statusName, w: f.warehouseStatus }))) !==
      JSON.stringify(group?.functions?.map(f => ({ c: f.assignedCrew, s: f.statusName, w: f.warehouseStatus })));

    if (funcsChanged) {
      const updateTimer = setTimeout(() => setJustUpdated(true), 0);
      const clearTimer = setTimeout(() => setJustUpdated(false), 2400);
      prevGroupRef.current = group;
      return () => {
        clearTimeout(updateTimer);
        clearTimeout(clearTimer);
      };
    }
    prevGroupRef.current = group;
  }, [group]);

  const projectColor = group.projectColor?.startsWith('#') 
    ? group.projectColor 
    : (group.projectColor ? `#${group.projectColor}` : '#14B4EC');

  // Total required vs assigned in group
  const totalRequired = group.functions.reduce((sum, f) => sum + (f.amount || 1), 0);
  const totalAssigned = group.functions.reduce((sum, f) => sum + (f.assignedCrew?.length || 0), 0);
  const isAllGroupAssigned = totalAssigned >= totalRequired;

  // Check if all functions in the group are completed
  const effectiveNow = nowMs ?? undefined;
  const isAllGroupDone = group.functions.every(f => isFunctionCompleted(f, effectiveNow));

  return (
    <div 
      className={`bg-white/[0.06] hover:bg-white/[0.09] border border-white/10 rounded-2xl p-2.5 flex flex-col gap-2 transition-all shadow-md relative overflow-hidden ${
        isAllGroupDone ? 'opacity-70 hover:opacity-100' : ''
      } ${justUpdated ? 'card-updated' : ''}`}
    >
      {/* Group Header: Project name & Function group pill */}
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
        <div className="min-w-0 flex items-center gap-2">
          <div 
            className="w-2.5 h-2.5 shrink-0 rounded-full shadow-sm"
            style={{ backgroundColor: projectColor }}
          />
          <div className="min-w-0">
            <span className="text-white font-bold text-xs truncate block max-w-[170px]" title={group.projectName}>
              {group.projectName}
            </span>
            {group.customerName && (
              <span className="text-white/60 text-[10px] truncate block max-w-[170px] font-medium">
                {group.customerName}
              </span>
            )}
          </div>
        </div>

        {/* Function Group Name Pill */}
        <div className="shrink-0 flex items-center gap-1.5">
          <span 
            className="bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[11px] font-bold px-2 py-0.5 rounded-lg flex items-center gap-1 shadow-sm"
            title={`Funktionsgrupp: ${group.groupName}`}
          >
            <span>📁</span>
            <span className="truncate max-w-[90px]">{shortenLeverans(group.groupName)}</span>
          </span>
        </div>
      </div>

      {/* Function Items inside this group */}
      <div className="space-y-1.5">
        {group.functions.map((func) => {
          const requiredAmount = func.amount || 1;
          const assignedCount = func.assignedCrew?.length || 0;
          const isFullyAssigned = assignedCount >= requiredAmount;
          const timeString = formatEventTimeBadge(func);
          const isMultiDay = !func.isUnscheduled && isMultiDayRange(func.planperiod_start, func.planperiod_end);
          const timeTooltip = isMultiDay ? formatFullDateRange(func.planperiod_start, func.planperiod_end) : timeString;
          
          const initials = func.assignedCrew?.map(c => {
            const parts = c.name.split(' ');
            if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
            return parts[0].substring(0, 2).toUpperCase();
          }).join(', ') || 'Ingen';

          const isInternalShift = !func.projectName || func.type === 'shift' || func.isInternalShift;
          const displayStatus = isInternalShift ? null : (func.statusName || 'Okänd');
          const projStatusClass = getStatusBadgeStyle(displayStatus);
          const warehouseInfo = !isInternalShift ? getWarehouseStatusInfo(func.warehouseStatus) : null;
          const isDone = isFunctionCompleted(func, effectiveNow);

          const itemStyleClass = isDone
            ? 'opacity-70 hover:opacity-100 bg-white/[0.03] border border-white/10 hover:border-white/20'
            : func.isUnscheduled
            ? 'bg-amber-500/[0.08] hover:bg-amber-500/[0.12] border border-amber-500/30 border-dashed'
            : 'bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 hover:border-white/20';

          const timeSizeClass = isMultiDay ? 'text-[11px]' : 'text-xs';
          const timeBadgeClass = isDone
            ? `bg-white/10 text-white/70 ${timeSizeClass} font-bold`
            : func.isUnscheduled
            ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40 text-xs font-bold'
            : `bg-white/15 text-white ${timeSizeClass} font-bold`;

          return (
            <div
              key={func.id}
              onClick={(e) => {
                e.stopPropagation();
                onFunctionClick(func);
              }}
              className={`active:scale-[0.98] transition-all rounded-xl p-2 cursor-pointer flex flex-col gap-1 shadow-sm ${itemStyleClass}`}
            >
              {/* Row 1: Time and Function Name */}
              <div className="flex justify-between items-center w-full gap-2">
                <div className={`${timeBadgeClass} px-2 py-0.5 rounded-md font-bold tracking-wide shrink-0 whitespace-nowrap`} title={timeTooltip}>
                  {timeString}
                </div>
                <div className={`font-bold ${isDone ? 'text-white/70' : 'text-white'} text-xs truncate min-w-0 text-right`} title={func.name}>
                  {shortenLeverans(func.name)}
                </div>
              </div>

              {/* Row 2: Status, Vehicle and Assignee info */}
              <div className="flex justify-between items-center w-full pt-1.5 border-t border-white/10 gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  {displayStatus && (
                    <span className={`text-[10px] px-2 py-0.5 rounded-full border ${projStatusClass} font-bold uppercase tracking-wider shrink-0`}>
                      {displayStatus}
                    </span>
                  )}
                  {warehouseInfo && (
                    <span 
                      className={`text-[10px] px-1.5 py-0.5 rounded-full border ${warehouseInfo.badgeClass} font-bold shrink-0 flex items-center shadow-sm cursor-help`}
                      title={`Lagerstatus: ${warehouseInfo.label}`}
                    >
                      <span>{warehouseInfo.icon}</span>
                    </span>
                  )}
                  {func.vehicleNames && func.vehicleNames.length > 0 && (
                    <span 
                      className="text-[10px] px-2 py-0.5 rounded-full border bg-white/10 text-white/85 border-white/20 font-medium truncate max-w-[150px]" 
                      title={func.vehicleNames.join(', ')}
                    >
                      🚚 {func.vehicleNames.join(', ')}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {func.isUnscheduled ? (
                    <div className="text-[10px] px-2 py-0.5 rounded font-bold text-amber-300 bg-amber-500/20 border border-amber-500/30">
                      ⚠️ Ej tidsatt
                    </div>
                  ) : (
                    <>
                      <div className={`text-[10px] px-1.5 py-0.5 rounded-md font-bold tracking-wider border ${isFullyAssigned ? 'text-green-300 bg-green-500/15 border-green-500/30' : 'text-red-300 bg-red-500/15 border-red-500/30'}`}>
                        [{initials}]
                      </div>
                      <div className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-0.5 ${isFullyAssigned ? 'bg-green-500/20 text-green-300 border-green-500/30' : 'bg-red-500/20 text-red-300 border-red-500/30'}`}>
                        {assignedCount} / {requiredAmount}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default memo(GroupedEventCard, areGroupedPropsEqual);

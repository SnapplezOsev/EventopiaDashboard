'use client';
import { memo, useMemo, useRef, useState, useEffect, useCallback } from 'react';
import {
  getStatusBadgeStyle,
  getWarehouseStatusInfo,
  formatEventTimeBadge,
  formatFullDateRange,
  isMultiDayRange,
  isFunctionCompleted,
  shortenLeverans
} from '@/lib/statusUtils';
import { getWeekDetails } from '@/lib/weekUtils';

// Shared 8-column grid definition for exact vertical alignment across sticky header & all rows:
// 1. Aktivitet  2. Projekt  3. Status (+ right-aligned warehouse icon)  4. Tid  5. Plats  6. Kund  7. Personal  8. Fordon
const WB_GRID_COLS =
  'grid grid-cols-[minmax(96px,0.72fr)_minmax(210px,2.05fr)_minmax(182px,1.24fr)_minmax(142px,1.05fr)_minmax(120px,0.95fr)_minmax(108px,0.85fr)_minmax(125px,1.0fr)_minmax(92px,0.68fr)] gap-2 items-center';

function formatCrewShortName(fullName) {
  if (!fullName || typeof fullName !== 'string') return '';
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

function getLocalDayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getIsoWeekForDate(date) {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  const year = utc.getUTCFullYear();
  return {
    weekNum,
    weekStr: `${year}-W${String(weekNum).padStart(2, '0')}`
  };
}

function formatDayHeader(date) {
  const raw = date.toLocaleDateString('sv-SE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatShortDate(date) {
  return date.toLocaleDateString('sv-SE', {
    day: 'numeric',
    month: 'short'
  });
}

function formatTimeShort(iso) {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
}

function formatDayMonthShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

function formatCompactTime(func) {
  const raw = formatEventTimeBadge(func);
  return raw.replace(/\s*–\s*/g, '–');
}

function isAppointmentLike(func) {
  return Boolean(
    func.type === 'appointment' ||
    func.type === 'google_calendar' ||
    func.source === 'google_calendar' ||
    String(func.id).startsWith('app-') ||
    String(func.id).startsWith('gcal-')
  );
}

function isInternalShiftLike(func) {
  return Boolean(!func.projectName || func.type === 'shift' || func.isInternalShift);
}

/**
 * Derive a short, uniform activity tag for the dedicated "Aktivitet" column:
 * e.g. "LEV", "RIGG", "RIV", "RET", "LEV/RET", "RIGG/RIV", "MÖTE", "KAL", "SKIFT".
 */
function getActivityTag(func) {
  if (!func) {
    return { label: '—', badgeClass: 'bg-white/5 text-white/40 border-white/10' };
  }

  const isGoogleCalendar =
    func.source === 'google_calendar' ||
    func.type === 'google_calendar' ||
    String(func.id).startsWith('gcal-');
  if (isGoogleCalendar) {
    return {
      label: 'KAL',
      title: 'Google Kalender',
      badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30'
    };
  }

  if (isAppointmentLike(func)) {
    return {
      label: 'MÖTE',
      title: 'Möte / Bokning',
      badgeClass: 'bg-orange-500/20 text-orange-300 border-orange-500/35'
    };
  }

  const detectPhases = (text) => {
    const t = (text || '').toLowerCase();
    return {
      rigg: /\brigg|etabler|setup|set-up|load[\s-]?in/.test(t) && !/nedrigg|nerigg|derig|de-rig/.test(t)
        ? true
        : /\brigg/.test(t),
      riv: /\briv|nedrigg|nerigg|avetabler|derig|de-rig|strike|teardown|tear[\s-]?down|load[\s-]?out/.test(t),
      lev: /leveran|\blev\b|utkör|transport ut|uttransport|delivery/.test(t),
      ret: /retur|\bret\b|hämt|hemkör|inkör|pickup|pick[\s-]?up/.test(t)
    };
  };

  const g = detectPhases(func.functionGroupName);
  const n = detectPhases(func.name);

  const groupMatches = [g.rigg, g.riv, g.lev, g.ret].filter(Boolean).length;
  const nameMatches = [n.rigg, n.riv, n.lev, n.ret].filter(Boolean).length;

  // Helper to map phase flags into concise whiteboard tags & distinct colors
  const buildTag = (p) => {
    if (p.rigg && p.riv) {
      return {
        label: 'RIGG/RIV',
        title: 'Rigg & Riv',
        badgeClass: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35'
      };
    }
    if (p.lev && p.ret) {
      return {
        label: 'LEV/RET',
        title: 'Leverans & Retur',
        badgeClass: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/35'
      };
    }
    if (p.rigg && p.lev) {
      return {
        label: 'LEV/RIGG',
        title: 'Leverans & Rigg',
        badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-400/35'
      };
    }
    if (p.riv && p.ret) {
      return {
        label: 'RIV/RET',
        title: 'Riv & Retur',
        badgeClass: 'bg-purple-500/20 text-purple-200 border-purple-400/35'
      };
    }
    if (p.rigg) {
      return {
        label: 'RIGG',
        title: 'Rigg',
        badgeClass: 'bg-blue-500/20 text-blue-300 border-blue-500/35'
      };
    }
    if (p.riv) {
      return {
        label: 'RIV',
        title: 'Riv',
        badgeClass: 'bg-purple-500/20 text-purple-300 border-purple-500/35'
      };
    }
    if (p.ret) {
      return {
        label: 'RET',
        title: 'Retur / Hämtning',
        badgeClass: 'bg-teal-500/20 text-teal-300 border-teal-500/35'
      };
    }
    if (p.lev) {
      return {
        label: 'LEV',
        title: 'Leverans',
        badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/35'
      };
    }
    return null;
  };

  // 1. Single explicit phase on the function group wins (e.g. "Lev lättlastbil" inside group "Retur" => RET)
  if (groupMatches === 1) {
    const tag = buildTag(g);
    if (tag) return tag;
  }

  // 2. Otherwise prefer explicit phase(s) from the function name (e.g. "Lev/Retur" inside "Rigg + Riv" => LEV/RET)
  if (nameMatches > 0) {
    const tag = buildTag(n);
    if (tag) return tag;
  }

  // 3. Combined phase from function group (e.g. "Rigg + Riv")
  if (groupMatches > 1) {
    const tag = buildTag(g);
    if (tag) return tag;
  }

  // 4. Internal shifts
  if (isInternalShiftLike(func)) {
    return {
      label: 'SKIFT',
      title: 'Internt skift',
      badgeClass: 'bg-white/10 text-white/70 border-white/15'
    };
  }

  // 5. General crew / event roles (Tekniker, DJ, Drift, etc.)
  const lowerName = (func.name || '').toLowerCase();
  if (lowerName.includes('teknik') || lowerName.includes('ljud') || lowerName.includes('ljus') || lowerName.includes('bild')) {
    return {
      label: 'TEKNIK',
      title: func.name,
      badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-500/30'
    };
  }
  if (lowerName.includes('dj')) {
    return {
      label: 'DJ',
      title: func.name,
      badgeClass: 'bg-fuchsia-500/15 text-fuchsia-200 border-fuchsia-500/30'
    };
  }
  if (lowerName.includes('drift') || lowerName.includes('event') || lowerName.includes('show')) {
    return {
      label: 'DRIFT',
      title: func.name,
      badgeClass: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/30'
    };
  }

  const fallbackSource = shortenLeverans(func.functionGroupName || func.name || 'ÖVRIGT').trim();
  const shortFallback = fallbackSource.split(/[\s/]+/)[0].slice(0, 8).toUpperCase();
  return {
    label: shortFallback || 'ÖVRIGT',
    title: func.functionGroupName || func.name || 'Aktivitet',
    badgeClass: 'bg-white/10 text-white/75 border-white/15'
  };
}

function getFunctionsForDay(functions, day) {
  const currentDayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0);
  const currentDayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);

  return functions
    .filter((f) => {
      if (!f || !f.planperiod_start) return false;
      const start = new Date(f.planperiod_start);
      const end = new Date(f.planperiod_end || f.planperiod_start);
      if (isNaN(start.getTime()) || start.getFullYear() < 2000) return false;

      const startsToday =
        start.getFullYear() === day.getFullYear() &&
        start.getMonth() === day.getMonth() &&
        start.getDate() === day.getDate();
      if (startsToday) return true;

      if (f.isUnscheduled) return false;

      // Multi-day event continuing past 04:00 AM on this day
      if (start < currentDayStart && end > currentDayStart) {
        const endHour = end.getHours() + end.getMinutes() / 60;
        return endHour > 4 || end > currentDayEnd;
      }

      return false;
    })
    .sort((a, b) => new Date(a.planperiod_start) - new Date(b.planperiod_start));
}

function organizeWhiteboardDayItems(dayFunctions, groupByProject) {
  if (!groupByProject) {
    return dayFunctions.map((func) => ({
      type: 'single',
      func,
      sortTime: new Date(func.planperiod_start).getTime()
    }));
  }

  const projectGroups = new Map();
  const standalone = [];

  for (const f of dayFunctions) {
    const isApp = isAppointmentLike(f);
    const isShift = isInternalShiftLike(f);
    const groupKey = !isApp && !isShift && f.projectId && f.projectName
      ? `proj-${f.projectId}`
      : null;

    if (groupKey) {
      if (!projectGroups.has(groupKey)) {
        projectGroups.set(groupKey, []);
      }
      projectGroups.get(groupKey).push(f);
    } else {
      standalone.push({
        type: 'single',
        func: f,
        sortTime: new Date(f.planperiod_start).getTime()
      });
    }
  }

  const result = [...standalone];

  for (const [key, funcs] of projectGroups.entries()) {
    const sorted = [...funcs].sort(
      (a, b) => new Date(a.planperiod_start) - new Date(b.planperiod_start)
    );
    if (sorted.length >= 2) {
      const first = sorted[0];
      const earliestStart = Math.min(...sorted.map((f) => new Date(f.planperiod_start).getTime()));
      const latestEnd = Math.max(
        ...sorted.map((f) => new Date(f.planperiod_end || f.planperiod_start).getTime())
      );

      const uniqueLocations = [...new Set(sorted.map((f) => (f.locationName || '').trim()).filter(Boolean))];
      const uniqueCustomers = [...new Set(sorted.map((f) => (f.customerName || '').trim()).filter(Boolean))];

      result.push({
        type: 'project_group',
        key,
        projectId: first.projectId,
        projectName: first.projectName,
        projectColor: first.projectColor,
        statusName: first.statusName,
        warehouseStatus: sorted.find((f) => f.warehouseStatus)?.warehouseStatus || null,
        sharedLocation: uniqueLocations.length === 1 ? uniqueLocations[0] : '',
        sharedCustomer: uniqueCustomers.length === 1 ? uniqueCustomers[0] : '',
        earliestStartIso: new Date(earliestStart).toISOString(),
        latestEndIso: new Date(latestEnd).toISOString(),
        functions: sorted,
        sortTime: earliestStart
      });
    } else {
      result.push({
        type: 'single',
        func: sorted[0],
        sortTime: new Date(sorted[0].planperiod_start).getTime()
      });
    }
  }

  return result.sort((a, b) => a.sortTime - b.sortTime);
}

function StatusCell({ statusName, warehouseStatus }) {
  const projStatusClass = getStatusBadgeStyle(statusName);
  const warehouseInfo = getWarehouseStatusInfo(warehouseStatus);

  if (!statusName && !warehouseInfo) {
    return (
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <span className="text-white/25 text-base leading-none">—</span>
        <span className="w-7 shrink-0" />
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-1.5 min-w-0 whitespace-nowrap">
      <div className="min-w-0 overflow-hidden flex items-center">
        {statusName ? (
          <span
            className={`text-[13px] px-2.5 py-0.5 rounded-full border ${projStatusClass} font-extrabold uppercase tracking-wide truncate leading-tight`}
            title={`Status: ${statusName}`}
          >
            {statusName}
          </span>
        ) : (
          <span className="text-white/25 text-base leading-none">—</span>
        )}
      </div>
      <div className="w-7 shrink-0 flex justify-end items-center">
        {warehouseInfo && (
          <span
            className="text-[18px] leading-none"
            title={`Lagerstatus: ${warehouseInfo.label}`}
          >
            {warehouseInfo.icon}
          </span>
        )}
      </div>
    </div>
  );
}

function ActivityCell({ func }) {
  const tag = getActivityTag(func);
  return (
    <div className="flex items-center min-w-0 whitespace-nowrap overflow-hidden">
      <span
        className={`inline-block text-sm font-black tracking-wider px-2 py-0.5 rounded-md border leading-tight truncate ${tag.badgeClass}`}
        title={tag.title || tag.label}
      >
        {tag.label}
      </span>
    </div>
  );
}

function CrewCell({ func, isAppointment, isDone }) {
  const requiredAmount = func.amount || 1;
  const assignedCrew = func.assignedCrew || [];
  const assignedCount = assignedCrew.length;
  const isFullyAssigned = assignedCount >= requiredAmount;

  if (func.isUnscheduled) {
    return (
      <div className="flex items-center min-w-0 whitespace-nowrap overflow-hidden">
        <span className="text-sm px-2 py-0.5 rounded font-bold text-amber-300 bg-amber-500/15 border border-amber-500/30 leading-tight">
          ⚠️ Ej tidsatt
        </span>
      </div>
    );
  }

  // Strictly single-line: show up to 2 short names ("Förnamn E.") inline, plus "+N" overflow pill with full tooltip
  const maxVisible = !isAppointment && !isFullyAssigned ? 1 : 2;
  const visibleCrew = assignedCrew.slice(0, maxVisible);
  const overflowCount = Math.max(0, assignedCrew.length - visibleCrew.length);
  const fullNamesTitle = assignedCrew.map((c) => c.name).join(', ');

  return (
    <div className="flex items-center gap-1 min-w-0 whitespace-nowrap overflow-hidden" title={fullNamesTitle || undefined}>
      {visibleCrew.map((c) => {
        const isLocal = c.source === 'local';
        const shortName = formatCrewShortName(c.name);
        const pillClass = isDone
          ? 'bg-white/10 text-white/75 border-white/15'
          : isLocal
          ? 'bg-emerald-500/15 text-emerald-200 border-amber-400/45'
          : 'bg-emerald-500/15 text-emerald-200 border-emerald-500/30';

        return (
          <span
            key={c.projectCrewId || `${c.crewId}-${c.name}`}
            className={`inline-flex items-center gap-1 text-[15px] font-bold px-2 py-0.5 rounded-md border truncate leading-tight ${pillClass}`}
          >
            {isLocal && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />}
            <span className="truncate">{shortName}</span>
          </span>
        );
      })}

      {overflowCount > 0 && (
        <span className="text-sm font-bold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-200 border border-emerald-500/30 shrink-0 leading-tight">
          +{overflowCount}
        </span>
      )}

      {!isAppointment && !isFullyAssigned && (
        <span
          className={`inline-flex items-center text-[15px] font-bold px-2 py-0.5 rounded-md border shrink-0 leading-tight ${
            assignedCount === 0
              ? 'bg-red-500/20 text-red-200 border-red-500/40'
              : 'bg-amber-500/20 text-amber-200 border-amber-500/40'
          }`}
        >
          {assignedCount === 0
            ? '[Ingen]'
            : `${assignedCount}/${requiredAmount}`}
        </span>
      )}

      {isAppointment && assignedCount === 0 && (
        <span className="text-white/25 text-base leading-none">—</span>
      )}
    </div>
  );
}

function VehiclesCell({ vehicleNames }) {
  if (!vehicleNames || vehicleNames.length === 0) {
    return <span className="text-white/25 text-base leading-none">—</span>;
  }

  const label = vehicleNames.join(', ');

  return (
    <div className="flex items-center min-w-0 whitespace-nowrap overflow-hidden" title={label}>
      <span className="inline-flex items-center gap-1 text-[15px] px-2 py-0.5 rounded-md bg-white/10 text-white/90 border border-white/15 font-medium truncate leading-tight">
        <span className="text-sm">🚚</span>
        <span className="truncate">{label}</span>
      </span>
    </div>
  );
}

function SkeletonRows({ count = 2 }) {
  return (
    <div className="divide-y divide-white/[0.04]">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={`${WB_GRID_COLS} px-3 py-1.5`}>
          <div className="h-3.5 w-12 bg-white/10 rounded" />
          <div className="h-3.5 w-3/4 bg-white/10 rounded" />
          <div className="h-3.5 w-20 bg-white/10 rounded" />
          <div className="h-3.5 w-16 bg-white/10 rounded" />
          <div className="h-3.5 w-2/3 bg-white/[0.07] rounded" />
          <div className="h-3.5 w-2/3 bg-white/[0.07] rounded" />
          <div className="h-3.5 w-24 bg-white/10 rounded" />
          <div className="h-3.5 w-14 bg-white/[0.07] rounded" />
        </div>
      ))}
    </div>
  );
}

const StandaloneRow = memo(function StandaloneRow({ func, onFunctionClick, nowMs }) {
  const isAppointment = isAppointmentLike(func);
  const isGoogleCalendar =
    func.source === 'google_calendar' ||
    func.type === 'google_calendar' ||
    String(func.id).startsWith('gcal-');
  const isInternalShift = isInternalShiftLike(func);
  const isDone = isFunctionCompleted(func, nowMs ?? undefined);

  const timeString = formatCompactTime(func);
  const isMultiDay = !func.isUnscheduled && isMultiDayRange(func.planperiod_start, func.planperiod_end);
  const timeTooltip = isMultiDay ? formatFullDateRange(func.planperiod_start, func.planperiod_end) : timeString;
  const displayStatus = isAppointment || isInternalShift ? null : func.statusName || 'Okänd';
  const warehouseStatus = !isAppointment && !isInternalShift ? func.warehouseStatus : null;

  const accentColor = func.projectColor
    ? func.projectColor.startsWith('#')
      ? func.projectColor
      : `#${func.projectColor}`
    : isGoogleCalendar
    ? '#3b82f6'
    : isAppointment
    ? '#f97316'
    : '#64748b';

  const rowClass = isDone
    ? 'opacity-65 hover:opacity-100 hover:bg-white/[0.06]'
    : func.isUnscheduled
    ? 'bg-amber-500/[0.06] hover:bg-amber-500/[0.12]'
    : 'hover:bg-white/[0.07]';

  const timeBadgeClass = isDone
    ? 'bg-white/10 text-white/65'
    : func.isUnscheduled
    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/35'
    : 'bg-white/10 text-white/95';

  const primaryTitle = func.projectName && !isAppointment ? func.projectName : shortenLeverans(func.name);
  const rowTooltip = func.projectName && !isAppointment
    ? `${func.projectName} — ${func.name}${func.functionGroupName ? ` (${func.functionGroupName})` : ''}`
    : func.name;

  const isUnknownCustomer = !func.customerName || func.customerName === 'Okänd Kund';

  return (
    <div
      onClick={() => onFunctionClick(func)}
      className={`${WB_GRID_COLS} px-3 py-1.5 min-h-[36px] cursor-pointer transition-colors duration-75 ${rowClass}`}
    >
      {/* 1. Aktivitet (LEV, RIGG, RIV, RET, MÖTE...) */}
      <ActivityCell func={func} />

      {/* 2. Projekt */}
      <div className="min-w-0 flex items-center gap-2 whitespace-nowrap overflow-hidden" title={rowTooltip}>
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: accentColor }}
        />
        <span className={`font-bold text-[18px] truncate leading-tight ${isDone ? 'text-white/75' : 'text-white'}`}>
          {primaryTitle}
        </span>
      </div>

      {/* 3. Status + right-aligned Warehouse icon */}
      <StatusCell statusName={displayStatus} warehouseStatus={warehouseStatus} />

      {/* 4. Tid */}
      <div className="min-w-0 whitespace-nowrap overflow-hidden" title={timeTooltip}>
        <span className={`inline-block max-w-full truncate ${isMultiDay ? 'text-[13px] tracking-tight' : 'text-[16px]'} font-mono font-bold px-2 py-0.5 rounded-md leading-tight ${timeBadgeClass}`}>
          {timeString}
        </span>
      </div>

      {/* 5. Plats */}
      <div className="min-w-0 whitespace-nowrap overflow-hidden">
        {func.locationName ? (
          <span className="text-[16px] text-white/90 font-medium truncate block leading-tight" title={func.locationName}>
            {func.locationName}
          </span>
        ) : (
          <span className="text-white/25 text-base leading-none">—</span>
        )}
      </div>

      {/* 6. Kund */}
      <div className="min-w-0 whitespace-nowrap overflow-hidden">
        {func.customerName ? (
          <span
            className={`text-[16px] truncate block leading-tight ${isUnknownCustomer ? 'text-white/30' : 'text-white/90 font-medium'}`}
            title={func.customerName}
          >
            {func.customerName}
          </span>
        ) : (
          <span className="text-white/25 text-base leading-none">—</span>
        )}
      </div>

      {/* 7. Personal */}
      <CrewCell func={func} isAppointment={isAppointment} isDone={isDone} />

      {/* 8. Fordon */}
      <VehiclesCell vehicleNames={func.vehicleNames} />
    </div>
  );
});

const ProjectGroupBlock = memo(function ProjectGroupBlock({ group, onFunctionClick, nowMs }) {
  const accentColor = group.projectColor
    ? group.projectColor.startsWith('#')
      ? group.projectColor
      : `#${group.projectColor}`
    : '#14B4EC';

  const effectiveNow = nowMs ?? undefined;
  const isAllDone = group.functions.every((f) => isFunctionCompleted(f, effectiveNow));
  const displayStatus = group.statusName || 'Okänd';

  const totalRequired = group.functions.reduce((sum, f) => sum + (f.amount || 1), 0);
  const totalAssigned = group.functions.reduce((sum, f) => sum + (f.assignedCrew?.length || 0), 0);
  const isFullyStaffed = totalAssigned >= totalRequired;

  const isSpanMultiDay = isMultiDayRange(group.earliestStartIso, group.latestEndIso);
  const spanStr = isSpanMultiDay
    ? `${formatDayMonthShort(group.earliestStartIso)} ${formatTimeShort(group.earliestStartIso)}–${formatDayMonthShort(group.latestEndIso)} ${formatTimeShort(group.latestEndIso)}`
    : `${formatTimeShort(group.earliestStartIso)}–${formatTimeShort(group.latestEndIso)}`;
  const spanTooltip = isSpanMultiDay ? formatFullDateRange(group.earliestStartIso, group.latestEndIso) : spanStr;
  const isUnknownCustomer = !group.sharedCustomer || group.sharedCustomer === 'Okänd Kund';

  return (
    <div className={isAllDone ? 'opacity-65 hover:opacity-100' : ''}>
      {/* Single-line Project Header Strip */}
      <div className={`${WB_GRID_COLS} px-3 py-1.5 min-h-[34px] bg-white/[0.04]`}>
        {/* 1. Aktivitet (shown per sub-row below) */}
        <div className="min-w-0 whitespace-nowrap">
          <span className="text-white/25 text-base select-none leading-none">—</span>
        </div>

        {/* 2. Projekt */}
        <div className="min-w-0 flex items-center gap-2 whitespace-nowrap overflow-hidden" title={group.projectName}>
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: accentColor }}
          />
          <span className="font-bold text-[18px] text-white truncate leading-tight">
            {group.projectName}
          </span>
          <span className="text-xs px-2 py-0.5 rounded bg-white/10 text-white/75 font-bold shrink-0 leading-none">
            {group.functions.length}
          </span>
        </div>

        {/* 3. Status + right-aligned Warehouse icon */}
        <StatusCell statusName={displayStatus} warehouseStatus={group.warehouseStatus} />

        {/* 4. Tid */}
        <div className="min-w-0 whitespace-nowrap overflow-hidden" title={spanTooltip}>
          <span className={`block truncate ${isSpanMultiDay ? 'text-xs tracking-tight' : 'text-sm'} font-mono font-semibold text-white/60 leading-tight`}>
            {spanStr}
          </span>
        </div>

        {/* 5. Plats */}
        <div className="min-w-0 whitespace-nowrap overflow-hidden">
          {group.sharedLocation ? (
            <span className="text-[16px] text-white/90 font-medium truncate block leading-tight" title={group.sharedLocation}>
              {group.sharedLocation}
            </span>
          ) : (
            <span className="text-white/25 text-base leading-none">—</span>
          )}
        </div>

        {/* 6. Kund */}
        <div className="min-w-0 whitespace-nowrap overflow-hidden">
          {group.sharedCustomer ? (
            <span
              className={`text-[16px] truncate block leading-tight ${isUnknownCustomer ? 'text-white/30' : 'text-white/90 font-medium'}`}
              title={group.sharedCustomer}
            >
              {group.sharedCustomer}
            </span>
          ) : (
            <span className="text-white/25 text-base leading-none">—</span>
          )}
        </div>

        {/* 7. Personal (Summary count) */}
        <div className="min-w-0 flex items-center whitespace-nowrap">
          <span
            className={`text-sm font-bold px-2 py-0.5 rounded-md border leading-tight ${
              isFullyStaffed
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-red-500/20 text-red-200 border-red-500/35'
            }`}
          >
            {isFullyStaffed
              ? `✓ ${totalAssigned}/${totalRequired}`
              : totalAssigned === 0
              ? '[Ingen]'
              : `${totalAssigned}/${totalRequired}`}
          </span>
        </div>

        {/* 8. Fordon */}
        <div className="min-w-0" />
      </div>

      {/* Single-line Function Sub-Rows */}
      <div className="divide-y divide-white/[0.03]">
        {group.functions.map((func) => {
          const isDone = isFunctionCompleted(func, effectiveNow);
          const timeString = formatCompactTime(func);
          const isMultiDay = !func.isUnscheduled && isMultiDayRange(func.planperiod_start, func.planperiod_end);
          const timeTooltip = isMultiDay ? formatFullDateRange(func.planperiod_start, func.planperiod_end) : timeString;
          const timeBadgeClass = isDone
            ? 'bg-white/10 text-white/60'
            : func.isUnscheduled
            ? 'bg-amber-500/20 text-amber-200 border border-amber-500/35'
            : 'bg-white/10 text-white/95';

          const showRowLocation =
            func.locationName && func.locationName.trim() !== group.sharedLocation;
          const showRowCustomer =
            func.customerName && func.customerName.trim() !== group.sharedCustomer;

          return (
            <div
              key={func.id}
              onClick={() => onFunctionClick(func)}
              className={`${WB_GRID_COLS} px-3 py-1.5 min-h-[34px] cursor-pointer transition-colors duration-75 hover:bg-white/[0.07] ${
                isDone ? 'opacity-65 hover:opacity-100' : ''
              } ${func.isUnscheduled ? 'bg-amber-500/[0.05]' : ''}`}
            >
              {/* 1. Aktivitet (LEV, RIGG, RIV, RET...) */}
              <ActivityCell func={func} />

              {/* 2. Projekt / Function detail */}
              <div className="min-w-0 pl-3.5 flex items-center gap-1.5 whitespace-nowrap overflow-hidden" title={func.name}>
                <span className="text-white/35 text-sm shrink-0 select-none">└</span>
                <span className={`text-[16px] font-medium truncate leading-tight ${isDone ? 'text-white/65' : 'text-white/90'}`}>
                  {shortenLeverans(func.name)}
                </span>
              </div>

              {/* 3. Status (inherited from project header above) */}
              <div className="min-w-0 whitespace-nowrap">
                <span className="text-white/20 text-base select-none leading-none">·</span>
              </div>

              {/* 4. Tid */}
              <div className="min-w-0 whitespace-nowrap overflow-hidden" title={timeTooltip}>
                <span className={`inline-block max-w-full truncate ${isMultiDay ? 'text-[13px] tracking-tight' : 'text-[16px]'} font-mono font-bold px-2 py-0.5 rounded-md leading-tight ${timeBadgeClass}`}>
                  {timeString}
                </span>
              </div>

              {/* 5. Plats */}
              <div className="min-w-0 whitespace-nowrap overflow-hidden">
                {showRowLocation ? (
                  <span className="text-[16px] text-white/85 truncate block leading-tight" title={func.locationName}>
                    {func.locationName}
                  </span>
                ) : (
                  <span className="text-white/20 text-base select-none leading-none">·</span>
                )}
              </div>

              {/* 6. Kund */}
              <div className="min-w-0 whitespace-nowrap overflow-hidden">
                {showRowCustomer ? (
                  <span className="text-[16px] text-white/85 truncate block leading-tight" title={func.customerName}>
                    {func.customerName}
                  </span>
                ) : (
                  <span className="text-white/20 text-base select-none leading-none">·</span>
                )}
              </div>

              {/* 7. Personal */}
              <CrewCell func={func} isAppointment={false} isDone={isDone} />

              {/* 8. Fordon */}
              <VehiclesCell vehicleNames={func.vehicleNames} />
            </div>
          );
        })}
      </div>
    </div>
  );
});

const DaySection = memo(function DaySection({
  bucket,
  isInitialLoading,
  isCurrentIsoWeek,
  onFunctionClick,
  nowMs,
  todayRef
}) {
  const isEmpty = !bucket.isWeekLoading && !isInitialLoading && bucket.organizedItems.length === 0;

  return (
    <section
      ref={bucket.isToday ? todayRef : null}
      className={bucket.isPastDay ? 'opacity-65' : ''}
      style={{ contain: 'layout style' }}
    >
      {/* Slim Week Divider on Mondays */}
      {bucket.showWeekDivider && (
        <div className="flex items-center gap-2.5 py-1">
          <div className="h-[1px] flex-1 bg-white/10" />
          <span className="text-[13px] font-bold uppercase tracking-widest text-blue-300/90 bg-blue-500/10 border border-blue-400/20 px-3 py-0.5 rounded-full leading-tight">
            Vecka {bucket.weekNum}
          </span>
          <div className="h-[1px] flex-1 bg-white/10" />
        </div>
      )}

      {isEmpty ? (
        /* Ultra-slim Empty Day Row */
        <div
          className={`flex items-center justify-between px-3 py-1.5 rounded-lg border ${
            bucket.isToday
              ? 'bg-blue-500/12 border-blue-400/35'
              : bucket.isWeekend
              ? 'bg-white/[0.015] border-white/[0.04]'
              : 'bg-white/[0.02] border-white/[0.05]'
          }`}
        >
          <div className="flex items-center gap-2">
            {bucket.isToday && <span className="w-2.5 h-2.5 rounded-full bg-blue-400 shrink-0" />}
            <h3
              className={`text-[15px] font-semibold tracking-wide leading-tight ${
                bucket.isToday
                  ? 'text-blue-200 font-bold'
                  : bucket.isWeekend
                  ? 'text-white/50'
                  : 'text-white/65'
              }`}
            >
              {bucket.dayHeader}
            </h3>
            {bucket.isToday && (
              <span className="text-xs font-black uppercase px-2 py-0.5 rounded-full bg-blue-500 text-white leading-none">
                Idag
              </span>
            )}
            {bucket.isTomorrow && (
              <span className="text-xs font-bold uppercase px-2 py-0.5 rounded-full bg-white/10 text-white/75 leading-none">
                Imorgon
              </span>
            )}
            {bucket.isMonday && (
              <span className="text-sm text-blue-300/85 bg-blue-500/10 px-2 py-0.5 rounded font-mono leading-none">
                v.{bucket.weekNum}
              </span>
            )}
          </div>
          <span className="text-sm text-white/35 font-mono select-none leading-none">
            Inga bokningar
          </span>
        </div>
      ) : (
        /* Active Day Container: Slim Date Header + Crisp Flat 1-Line Rows */
        <div
          className={`rounded-xl border overflow-hidden ${
            bucket.isToday
              ? 'bg-blue-500/[0.05] border-blue-400/40'
              : 'bg-white/[0.02] border-white/[0.08]'
          }`}
        >
          {/* Compact Date & Day Header Row */}
          <div
            className={`px-3 py-1.5 flex items-center justify-between border-b ${
              bucket.isToday
                ? 'bg-blue-500/15 border-blue-400/25'
                : bucket.isWeekend
                ? 'bg-indigo-500/[0.06] border-white/[0.06]'
                : 'bg-white/[0.04] border-white/[0.06]'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {bucket.isToday && <span className="w-2.5 h-2.5 rounded-full bg-blue-400 shrink-0" />}
              <h3 className="text-[18px] font-bold text-white tracking-wide leading-tight">
                {bucket.dayHeader}
              </h3>
              {bucket.isToday && (
                <span className="text-xs font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-500 text-white leading-none">
                  Idag
                </span>
              )}
              {bucket.isTomorrow && (
                <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/12 text-white/85 leading-none">
                  Imorgon
                </span>
              )}
              {bucket.isMonday && (
                <span
                  className={`text-sm font-mono px-2 py-0.5 rounded leading-none ${
                    isCurrentIsoWeek ? 'text-blue-300/90 bg-blue-500/10' : 'text-white/60 bg-white/5'
                  }`}
                >
                  v.{bucket.weekNum}
                </span>
              )}
            </div>
          </div>

          {/* Activities Under This Day */}
          {bucket.isWeekLoading || isInitialLoading ? (
            <SkeletonRows count={bucket.isToday ? 3 : 2} />
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {bucket.organizedItems.map((item) => {
                if (item.type === 'project_group') {
                  return (
                    <ProjectGroupBlock
                      key={`${bucket.key}-${item.key}`}
                      group={item}
                      onFunctionClick={onFunctionClick}
                      nowMs={nowMs}
                    />
                  );
                }
                return (
                  <StandaloneRow
                    key={`${bucket.key}-${item.func.id}`}
                    func={item.func}
                    onFunctionClick={onFunctionClick}
                    nowMs={nowMs}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
});

export default function WhiteboardView({
  functions = [],
  startOffsetDays = 0,
  weeksForward = 3,
  loadingWeekStrs = [],
  onLoadEarlier,
  onLoadMore,
  onResetRange,
  onFunctionClick,
  isInitialLoading = false
}) {
  const scrollContainerRef = useRef(null);
  const todayRef = useRef(null);
  const [nowMs, setNowMs] = useState(null);
  const [groupByProject, setGroupByProject] = useState(true);
  const [todayVisible, setTodayVisible] = useState(true);

  // Restore user preference for project grouping
  useEffect(() => {
    try {
      const saved = localStorage.getItem('dashboard_whiteboard_group_by_project');
      if (saved !== null) {
        const parsed = saved === 'true';
        const timer = setTimeout(() => setGroupByProject(parsed), 0);
        return () => clearTimeout(timer);
      }
    } catch (e) {}
  }, []);

  const handleToggleGroupByProject = useCallback(() => {
    setGroupByProject((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('dashboard_whiteboard_group_by_project', String(next));
      } catch (e) {}
      return next;
    });
  }, []);

  // Periodic clock for completion status (every 60s to minimize re-renders)
  useEffect(() => {
    const initTimer = setTimeout(() => setNowMs(Date.now()), 0);
    const interval = setInterval(() => setNowMs(Date.now()), 60000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, []);

  // Lightweight IntersectionObserver to detect when Today is scrolled out of view
  useEffect(() => {
    const root = scrollContainerRef.current;
    const target = todayRef.current;
    if (!root || !target || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setTodayVisible(entry.isIntersecting);
        }
      },
      { root, threshold: 0.05 }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [startOffsetDays, weeksForward]);

  const scrollToToday = useCallback((behavior = 'smooth') => {
    if (todayRef.current && scrollContainerRef.current) {
      const container = scrollContainerRef.current;
      const targetTop = Math.max(0, todayRef.current.offsetTop - 36);
      container.scrollTo({ top: targetTop, behavior });
    } else if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior });
    }
  }, []);

  // Listen for global reset / jump-to-today events
  useEffect(() => {
    const handleReset = () => {
      if (onResetRange) onResetRange();
      setTimeout(() => scrollToToday('smooth'), 60);
    };
    const handleJumpToday = () => {
      scrollToToday('smooth');
    };
    window.addEventListener('reset-whiteboard-scroll', handleReset);
    window.addEventListener('whiteboard-jump-today', handleJumpToday);
    return () => {
      window.removeEventListener('reset-whiteboard-scroll', handleReset);
      window.removeEventListener('whiteboard-jump-today', handleJumpToday);
    };
  }, [onResetRange, scrollToToday]);

  // Build ordered list of calendar days from (today + startOffsetDays) through (today + weeksForward*7 - 1)
  const { days, todayKey, tomorrowKey, rangeLabel, earlierLabel } = useMemo(() => {
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const tomorrowMidnight = new Date(todayMidnight);
    tomorrowMidnight.setDate(todayMidnight.getDate() + 1);

    const startDay = new Date(todayMidnight);
    startDay.setDate(todayMidnight.getDate() + startOffsetDays);

    const endDay = new Date(todayMidnight);
    endDay.setDate(todayMidnight.getDate() + weeksForward * 7 - 1);

    const list = [];
    const cursor = new Date(startDay);
    while (cursor <= endDay) {
      list.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }

    const startWeek = getIsoWeekForDate(startDay).weekNum;
    const endWeek = getIsoWeekForDate(endDay).weekNum;
    const weekSpan = startWeek === endWeek ? `v.${startWeek}` : `v.${startWeek}–v.${endWeek}`;
    const label = `${formatShortDate(startDay)} – ${formatShortDate(endDay)} (${weekSpan})`;

    const todayIsoDay = todayMidnight.getDay() || 7;
    let prevLabel = 'Föregående vecka';
    if (startOffsetDays === 0 && todayIsoDay > 1) {
      prevLabel = 'Visa från måndag';
    }

    return {
      days: list,
      todayKey: getLocalDayKey(todayMidnight),
      tomorrowKey: getLocalDayKey(tomorrowMidnight),
      rangeLabel: label,
      earlierLabel: prevLabel
    };
  }, [startOffsetDays, weeksForward]);

  const loadingWeekSet = useMemo(() => new Set(loadingWeekStrs || []), [loadingWeekStrs]);

  // Pre-compute day buckets
  const dayBuckets = useMemo(() => {
    return days.map((day, idx) => {
      const key = getLocalDayKey(day);
      const { weekNum, weekStr } = getIsoWeekForDate(day);
      const dayFunctions = getFunctionsForDay(functions, day);
      const organizedItems = organizeWhiteboardDayItems(dayFunctions, groupByProject);
      const unassignedCount = dayFunctions.filter(
        (f) => !isAppointmentLike(f) && !f.isUnscheduled && (!f.assignedCrew || f.assignedCrew.length < (f.amount || 1))
      ).length;
      const isWeekLoading = loadingWeekSet.has(weekStr) && dayFunctions.length === 0;
      const isMonday = day.getDay() === 1;
      const isWeekend = day.getDay() === 0 || day.getDay() === 6;
      const isPastDay = key < todayKey;
      const showWeekDivider = idx > 0 && isMonday;

      return {
        day,
        key,
        weekNum,
        weekStr,
        dayHeader: formatDayHeader(day),
        dayFunctions,
        organizedItems,
        unassignedCount,
        isWeekLoading,
        isToday: key === todayKey,
        isTomorrow: key === tomorrowKey,
        isMonday,
        isWeekend,
        isPastDay,
        showWeekDivider
      };
    });
  }, [days, functions, groupByProject, loadingWeekSet, todayKey, tomorrowKey]);

  const totalUnassigned = useMemo(
    () => dayBuckets.reduce((sum, b) => sum + (b.isPastDay ? 0 : b.unassignedCount), 0),
    [dayBuckets]
  );

  const isAnyLoadingMore = loadingWeekStrs && loadingWeekStrs.length > 0;
  const currentWeekInfo = useMemo(() => getWeekDetails(0), []);

  return (
    <div className="h-full flex flex-col bg-[#0b1224]/95 rounded-2xl border border-white/10 overflow-hidden relative">
      {/* Compact Whiteboard Control Bar */}
      <div className="px-3 py-1.5 bg-white/[0.02] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {onLoadEarlier && (
            <button
              onClick={onLoadEarlier}
              className="px-3 py-1 rounded-lg bg-white/5 hover:bg-white/12 active:scale-95 border border-white/10 text-white/80 hover:text-white text-sm font-semibold transition-colors flex items-center gap-1 cursor-pointer shrink-0"
              title="Visa tidigare dagar"
            >
              <span>↑</span>
              <span>{earlierLabel}</span>
            </button>
          )}

          <span className="text-sm font-semibold text-white/75 px-2.5 py-1 rounded-lg bg-black/25 border border-white/5 truncate">
            📅 {rangeLabel}
          </span>

          {(!todayVisible || startOffsetDays < 0) && (
            <button
              onClick={() => scrollToToday('smooth')}
              className="px-3 py-1 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 active:scale-95 border border-blue-400/35 text-blue-200 text-sm font-bold transition-colors cursor-pointer shrink-0"
            >
              Till idag
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {totalUnassigned > 0 && (
            <span className="text-sm font-bold px-2.5 py-0.5 rounded-lg bg-red-500/15 text-red-200 border border-red-500/30 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-400" />
              <span>{totalUnassigned} obemannade</span>
            </span>
          )}

          <button
            onClick={handleToggleGroupByProject}
            className={`px-3 py-1 rounded-lg text-sm font-bold border transition-colors active:scale-95 flex items-center gap-1.5 cursor-pointer ${
              groupByProject
                ? 'bg-blue-500/20 text-blue-200 border-blue-400/35 hover:bg-blue-500/30'
                : 'bg-white/5 text-white/65 border-white/10 hover:text-white hover:bg-white/10'
            }`}
            title="Gruppera flera aktiviteter som tillhör samma projekt på samma dag"
          >
            <span>{groupByProject ? '🗂️' : '📄'}</span>
            <span>Gruppera projekt</span>
            <span
              className={`text-xs px-1.5 py-0.5 rounded-full leading-none ${
                groupByProject ? 'bg-blue-400 text-black font-black' : 'bg-white/10 text-white/65'
              }`}
            >
              {groupByProject ? 'På' : 'Av'}
            </span>
          </button>
        </div>
      </div>

      {/* Scrollable Whiteboard Area — zero backdrop-blur & zero scroll-reflow for 60fps scrolling */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto custom-scrollbar relative"
        style={{ willChange: 'scroll-position' }}
      >
        <div className="min-w-[1140px] pb-4">
          {/* Opaque Sticky 8-Column Header */}
          <div className="sticky top-0 z-20 bg-[#0d1528] border-b border-white/10 px-2.5 py-2">
            <div className={`${WB_GRID_COLS} px-3 text-[13px] font-extrabold uppercase tracking-wider text-white/65`}>
              <div>Aktivitet</div>
              <div>Projekt</div>
              <div className="flex items-center justify-between">
                <span>Status</span>
                <span className="w-7 text-right text-sm text-white/50" title="Lagerstatus">📦</span>
              </div>
              <div>Tid</div>
              <div>Plats</div>
              <div>Kund</div>
              <div>Personal</div>
              <div>Fordon</div>
            </div>
          </div>

          {/* Rolling Day-by-Day Sections */}
          <div className="px-2.5 pt-2 space-y-1.5">
            {dayBuckets.map((bucket) => (
              <DaySection
                key={bucket.key}
                bucket={bucket}
                isInitialLoading={isInitialLoading}
                isCurrentIsoWeek={bucket.weekStr === currentWeekInfo.weekStr}
                onFunctionClick={onFunctionClick}
                nowMs={nowMs}
                todayRef={todayRef}
              />
            ))}

            {/* Bottom Load More Weeks Action */}
            {onLoadMore && (
              <div className="pt-2 pb-1 flex justify-center">
                <button
                  onClick={onLoadMore}
                  disabled={isAnyLoadingMore}
                  className="px-5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] active:scale-95 disabled:opacity-50 border border-white/15 text-white text-xs font-bold transition-colors flex items-center gap-2 cursor-pointer"
                >
                  {isAnyLoadingMore ? (
                    <>
                      <span className="w-3 h-3 border-2 border-white/25 border-t-blue-400 rounded-full animate-spin" />
                      <span>Laddar fler veckor...</span>
                    </>
                  ) : (
                    <>
                      <span>↓</span>
                      <span>Ladda fler veckor (+2 veckor)</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

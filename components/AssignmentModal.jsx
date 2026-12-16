'use client';
import { useState } from 'react';
import { getStatusBadgeStyle, formatEventTimeBadge, formatFullDateRange, isMultiDayRange, isFunctionCompleted, shortenLeverans, getWarehouseStatusInfo } from '@/lib/statusUtils';

export default function AssignmentModal({ 
  func, 
  crew, 
  onAssign, 
  onUnassign, 
  onEditMeeting, 
  onDeleteMeeting, 
  onClose 
}) {
  const [crewSearch, setCrewSearch] = useState('');
  const [crewCategoryTab, setCrewCategoryTab] = useState('internal'); // 'internal' | 'freelancer'

  if (!func) return null;

  const formatTime = (isoString) => {
    if (!isoString) return '';
    return new Date(isoString).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  };
  const formatDate = (isoString) => {
    if (!isoString) return '';
    return new Date(isoString).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' });
  };

  const isAppointment = func.type === 'appointment' || func.type === 'google_calendar' || func.source === 'google_calendar' || String(func.id).startsWith('app-') || String(func.id).startsWith('gcal-');
  const isGoogleCalendar = func.source === 'google_calendar' || func.type === 'google_calendar' || String(func.id).startsWith('gcal-');
  const isInternalShift = !func.projectName || func.type === 'shift' || func.isInternalShift;
  const isDone = isFunctionCompleted(func);

  const internalCrew = crew?.internal || [];
  const freelancerCrew = crew?.freelancers || [];

  const activeCrewList = crewCategoryTab === 'internal' ? internalCrew : freelancerCrew;
  const filteredCrew = activeCrewList.filter(c => 
    !crewSearch.trim() || c.name.toLowerCase().includes(crewSearch.toLowerCase())
  );

  const assignedCrewIds = new Set(func.assignedCrew?.map(c => c.crewId) || []);
  const requiredAmount = func.amount || 1;
  const assignedCount = func.assignedCrew?.length || 0;
  const isFullyAssigned = assignedCount >= requiredAmount;
  const statusBadgeClass = getStatusBadgeStyle(func.statusName);
  const warehouseInfo = !isAppointment && !isInternalShift ? getWarehouseStatusInfo(func.warehouseStatus) : null;

  return (
    <div 
      className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div 
        className="bg-slate-900/95 border border-white/10 rounded-3xl w-full max-w-4xl lg:max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* Header */}
        <div className="p-6 md:p-7 border-b border-white/10 bg-white/5 relative shrink-0">
          <div className="flex justify-between items-start gap-4">
            <div className="flex-1 min-w-0 pr-4">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                {isAppointment ? (
                  <span className={`${isGoogleCalendar ? 'bg-blue-500/20 text-blue-300 border-blue-500/30' : 'bg-orange-500/20 text-orange-400 border-orange-500/30'} px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider border`}>
                    {isGoogleCalendar ? 'Google Kalender' : 'Möte'}
                  </span>
                ) : (
                  <span className="bg-blue-500/20 text-blue-400 border border-blue-500/30 px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider">
                    {func.type === 'project' ? 'Projekt' : 'Funktion'}
                  </span>
                )}

                <div className={`text-sm px-3 py-1 rounded-lg font-medium border ${func.isUnscheduled ? 'text-amber-200 bg-amber-500/20 border-amber-500/30' : 'text-white/80 bg-black/40 border-white/10'}`}>
                  {func.isUnscheduled
                    ? formatEventTimeBadge(func)
                    : func.isAllDay
                    ? isMultiDayRange(func.planperiod_start, func.planperiod_end)
                      ? `${formatDate(func.planperiod_start)} – ${formatDate(func.planperiod_end)} | Hela dagen`
                      : `${formatDate(func.planperiod_start)} | Hela dagen`
                    : isMultiDayRange(func.planperiod_start, func.planperiod_end)
                    ? `${formatDate(func.planperiod_start)} ${formatTime(func.planperiod_start)} – ${formatDate(func.planperiod_end)} ${formatTime(func.planperiod_end)}`
                    : `${formatDate(func.planperiod_start)} | ${formatTime(func.planperiod_start)} – ${formatTime(func.planperiod_end)}`
                  }
                </div>

                {!isAppointment && !isInternalShift && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span 
                      className={`text-xs px-2.5 py-1 rounded-lg font-semibold uppercase tracking-wider border ${statusBadgeClass}`}
                      title="Projektstatus i Rentman"
                    >
                      {func.statusName || 'Okänd'}
                    </span>
                    {warehouseInfo && (
                      <span 
                        className={`text-xs px-2.5 py-1 rounded-lg font-semibold uppercase tracking-wider border ${warehouseInfo.badgeClass} flex items-center gap-1.5 shadow-sm`}
                        title="Lagerstatus / Godshantering"
                      >
                        <span>{warehouseInfo.icon}</span>
                        <span>Lager: {warehouseInfo.label}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
              <h2 className="text-2xl md:text-3xl font-bold text-white leading-tight truncate">{shortenLeverans(func.name)}</h2>
              {!isAppointment && func.projectName && (
                <div className="text-lg font-medium text-white/60 truncate mt-0.5 flex items-center gap-2">
                  <span>{func.projectName}</span>
                  {func.functionGroupName && (
                    <span className="text-xs bg-blue-500/20 text-blue-300 border border-blue-500/30 px-2 py-0.5 rounded-lg font-bold">
                      📁 {shortenLeverans(func.functionGroupName)}
                    </span>
                  )}
                </div>
              )}
              {!isAppointment && !func.projectName && func.functionGroupName && (
                <div className="text-sm font-medium text-blue-300 truncate mt-0.5 flex items-center gap-1.5">
                  <span>📁 Funktionsgrupp: {shortenLeverans(func.functionGroupName)}</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isAppointment && onEditMeeting && (
                <button
                  onClick={() => {
                    onClose();
                    onEditMeeting(func);
                  }}
                  className="px-4 py-2 bg-orange-600/30 border border-orange-500/40 hover:bg-orange-600/50 active:scale-95 text-orange-200 rounded-xl text-sm font-semibold transition-all flex items-center gap-1.5 shadow-sm"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                  Redigera
                </button>
              )}
              {func.projectColor && (
                <div 
                  className="w-8 h-8 rounded-full shadow-lg border-2 border-white/20" 
                  style={{ backgroundColor: func.projectColor.startsWith('#') ? func.projectColor : `#${func.projectColor}` }}
                />
              )}
              <button
                onClick={onClose}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/70 hover:text-white flex items-center justify-center text-lg ml-2"
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        {/* Unscheduled Warning Banner */}
        {func.isUnscheduled && (
          <div className="mx-6 mt-4 p-4 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-200 flex items-start gap-3 shrink-0">
            <span className="text-2xl shrink-0">⚠️</span>
            <div className="text-sm flex-1">
              <div className="font-bold text-amber-100 text-base flex flex-wrap items-center justify-between gap-2">
                <span>Funktionen saknar fasta timmar på tidslinjen i Rentman</span>
                <span className="text-xs bg-amber-500/25 border border-amber-500/30 text-amber-200 px-2.5 py-0.5 rounded-full font-bold">
                  Ej schemalagd
                </span>
              </div>

              {/* Interval & Duration summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2.5">
                {func.durationHours && (
                  <div className="bg-black/30 rounded-xl p-2.5 border border-amber-500/25">
                    <span className="text-[10px] uppercase font-bold text-amber-300/70 block">Arbetstid / Varaktighet</span>
                    <span className="text-sm font-bold text-amber-100">⏱️ {func.durationHours} timmar</span>
                  </div>
                )}
                {func.intervalStart && func.intervalEnd && (
                  <div className="bg-black/30 rounded-xl p-2.5 border border-amber-500/25">
                    <span className="text-[10px] uppercase font-bold text-amber-300/70 block">Tillåtet tidsintervall / Tidsperiod</span>
                    <span className="text-xs font-semibold text-amber-100">
                      📅 {formatFullDateRange(func.intervalStart, func.intervalEnd)}
                    </span>
                  </div>
                )}
              </div>

              <div className="text-amber-200/90 mt-2.5 text-xs leading-relaxed">
                I Rentman är funktionen markerad som ej schemalagd eftersom den inte tilldelats fasta timmar. Rentman tillåter inte att personal tilldelas förrän funktionen schemalagts på tidslinjen.
              </div>
              <div className="mt-2 text-xs text-amber-300 font-semibold bg-black/20 px-3 py-1 rounded-lg inline-block border border-amber-500/20">
                💡 Åtgärd: Öppna projektet i Rentman &rarr; Dra ut funktionen på Crew Scheduler &rarr; Tilldela därefter.
              </div>
            </div>
          </div>
        )}

        {/* Body - Split 2-Column Layout */}
        <div className="p-5 md:p-6 overflow-y-auto flex-1 custom-scrollbar">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
            
            {/* Column 1 (Left): Info & Assigned Crew */}
            <div className="md:col-span-5 flex flex-col gap-4">
              
              {/* Structured Info Cards */}
              <div className="grid grid-cols-2 gap-2.5">
                {(!isAppointment || func.customerName) && (
                  <div className="bg-white/[0.03] p-3 rounded-xl border border-white/5 flex gap-2.5 items-center">
                    <div className="w-8 h-8 rounded-full bg-blue-500/10 flex items-center justify-center shrink-0">
                      <svg className="w-3.5 h-3.5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-white/40">Kund</p>
                      <p className="text-white font-medium truncate text-xs">{func.customerName || 'Okänd'}</p>
                    </div>
                  </div>
                )}
                
                <div className="bg-white/[0.03] p-3 rounded-xl border border-white/5 flex gap-2.5 items-center">
                  <div className="w-8 h-8 rounded-full bg-green-500/10 flex items-center justify-center shrink-0">
                    <svg className="w-3.5 h-3.5 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-white/40">Plats</p>
                    <p className="text-white font-medium truncate text-xs">{func.locationName || 'Okänd'}</p>
                  </div>
                </div>

                {!isAppointment && func.vehicleNames?.length > 0 && (
                  <div className="col-span-2 bg-white/[0.03] p-3 rounded-xl border border-white/5 flex gap-2.5 items-center">
                    <div className="w-8 h-8 rounded-full bg-yellow-500/10 flex items-center justify-center shrink-0 text-xs">
                      🚚
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-white/40">Fordon</p>
                      <p className="text-white font-medium truncate text-xs">{func.vehicleNames.join(', ')}</p>
                    </div>
                  </div>
                )}

                {!isAppointment && !isInternalShift && warehouseInfo && (
                  <div className="col-span-2 bg-white/[0.03] p-3 rounded-xl border border-white/5 flex gap-2.5 items-center">
                    <div className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center shrink-0 text-sm">
                      {warehouseInfo.icon}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider font-bold text-white/40">Lagerstatus (Rentman)</p>
                      <p className="text-white font-medium truncate text-xs flex items-center gap-1.5">
                        <span className={`inline-block w-2 h-2 rounded-full ${warehouseInfo.dotClass}`} />
                        <span>{warehouseInfo.label}</span>
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {func.remark && (
                <div className="bg-white/[0.02] p-3.5 rounded-xl border border-white/10">
                  <p className="text-[10px] uppercase tracking-wider font-bold text-white/40 mb-1">Anteckning</p>
                  <p className="text-white/80 whitespace-pre-wrap text-xs leading-relaxed">{func.remark}</p>
                </div>
              )}

              {/* Assigned Crew Section - Stably Scrollable */}
              <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-4 flex flex-col flex-1 min-h-[220px]">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">Tilldelade personer</h3>
                  {!isAppointment ? (
                    <div className={`text-xs px-2 py-0.5 rounded-full font-bold border ${isFullyAssigned ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/20 text-amber-300 border-amber-500/30'}`}>
                      {assignedCount} / {requiredAmount} st
                    </div>
                  ) : (
                    <div className="text-xs px-2 py-0.5 rounded-full font-bold border bg-blue-500/20 text-blue-300 border-blue-500/30">
                      {assignedCount} st
                    </div>
                  )}
                </div>

                <div className="flex-1 space-y-2 overflow-y-auto max-h-[240px] md:max-h-[300px] custom-scrollbar pr-1">
                  {func.assignedCrew && func.assignedCrew.length > 0 ? (
                    func.assignedCrew.map((c, i) => (
                      <div 
                        key={c.projectCrewId || i} 
                        className="flex justify-between items-center bg-white/[0.04] hover:bg-white/[0.06] p-2.5 rounded-xl border border-white/10 transition-all"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-7 rounded-full bg-blue-500/20 text-blue-300 flex items-center justify-center shrink-0 font-bold text-[11px] uppercase border border-blue-500/30">
                            {c.name ? c.name.substring(0, 2) : '?'}
                          </div>
                          <div className="min-w-0">
                            <p className="text-white font-medium truncate text-xs">{c.name || 'Okänd'}</p>
                            <p className="text-emerald-400 text-[9px] font-bold uppercase tracking-wider">Tilldelad</p>
                          </div>
                        </div>
                        {onUnassign && c.projectCrewId && (
                          <button
                            onClick={() => onUnassign(c.projectCrewId, isAppointment, func.id, c.crewId)}
                            className="px-2 py-1 text-[11px] bg-red-500/10 hover:bg-red-500/25 active:scale-95 text-red-300 rounded-lg font-semibold transition-all border border-red-500/20"
                          >
                            Ta bort
                          </button>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="h-full min-h-[140px] flex flex-col items-center justify-center p-4 text-center rounded-xl border border-dashed border-white/10 bg-white/[0.01]">
                      <svg className="w-8 h-8 text-white/20 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                      </svg>
                      <p className="text-white/40 text-xs">Ingen personal tilldelad än.</p>
                      <p className="text-white/25 text-[11px] mt-0.5">Välj personer till höger för att tilldela.</p>
                    </div>
                  )}
                </div>
              </div>

            </div>

            {/* Column 2 (Right): Staff Selection Picker (or Unscheduled Guidance) */}
            {func.isUnscheduled ? (
              <div className="md:col-span-7 bg-amber-500/[0.04] border border-amber-500/20 rounded-2xl p-6 flex flex-col items-center justify-center text-center">
                <div className="w-16 h-16 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center justify-center text-3xl mb-4">
                  ⏱️
                </div>
                <h3 className="text-lg font-bold text-amber-100 mb-2">Kan ej bemannas i dashboarden</h3>
                <p className="text-sm text-amber-200/80 max-w-md leading-relaxed mb-5">
                  Funktionen har en beräknad varaktighet {func.durationHours ? `på ${func.durationHours} timmar` : ''} {func.intervalStart && func.intervalEnd ? `inom tidsperioden (${formatFullDateRange(func.intervalStart, func.intervalEnd)})` : ''}, men saknar fasta timmar på Rentmans tidslinje. Rentman kräver att funktionen placeras på tidslinjen innan personal kan tilldelas.
                </p>
                <div className="bg-black/40 px-5 py-3 rounded-2xl text-xs text-amber-300 border border-amber-500/30 font-medium max-w-md text-left flex items-start gap-2.5">
                  <span className="text-base shrink-0">💡</span>
                  <div>
                    <span className="font-bold text-amber-200 block mb-0.5">Hur du schemalägger i Rentman:</span>
                    Öppna projektet &rarr; Gå till <span className="font-semibold text-white">Crew Scheduler</span> &rarr; Dra ut funktionen till önskade timmar &rarr; Uppdatera sedan dashboarden.
                  </div>
                </div>
              </div>
            ) : (
              onAssign && (
                <div className="md:col-span-7 bg-white/[0.02] border border-white/10 rounded-2xl p-4 flex flex-col h-full">
                  <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
                    <h3 className="text-sm font-bold text-white uppercase tracking-wider">Tilldela personal</h3>
                    
                    {/* Search */}
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Sök personal..."
                        value={crewSearch}
                        onChange={(e) => setCrewSearch(e.target.value)}
                        className="bg-white/5 border border-white/10 rounded-xl pl-3 pr-7 py-1.5 text-xs text-white placeholder-white/30 focus:outline-none focus:border-white/30 w-44"
                      />
                      {crewSearch && (
                        <button 
                          onClick={() => setCrewSearch('')} 
                          className="absolute right-2 top-1.5 text-white/40 hover:text-white text-xs"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Category Tabs */}
                  <div className="flex gap-2 mb-3">
                    <button
                      onClick={() => setCrewCategoryTab('internal')}
                      className={`py-1.5 px-3.5 rounded-xl text-xs font-semibold transition-all ${
                        crewCategoryTab === 'internal'
                          ? 'bg-blue-600 text-white shadow-md'
                          : 'bg-white/5 text-white/60 hover:text-white'
                      }`}
                    >
                      Intern personal ({internalCrew.length})
                    </button>
                    <button
                      onClick={() => setCrewCategoryTab('freelancer')}
                      className={`py-1.5 px-3.5 rounded-xl text-xs font-semibold transition-all ${
                        crewCategoryTab === 'freelancer'
                          ? 'bg-purple-600 text-white shadow-md'
                          : 'bg-white/5 text-white/60 hover:text-white'
                      }`}
                    >
                      Frilansare ({freelancerCrew.length})
                    </button>
                  </div>

                  {/* Fixed Height Crew List Grid - ZERO Layout Shift When Adding */}
                  <div className="grid grid-cols-2 gap-2 h-[340px] overflow-y-auto custom-scrollbar pr-1 content-start">
                    {filteredCrew.map(c => {
                      const isAssigned = assignedCrewIds.has(c.id);
                      return (
                        <button
                          key={c.id}
                          disabled={isAssigned}
                          onClick={() => onAssign(c.id)}
                          className={`p-2.5 rounded-xl border text-left flex justify-between items-center transition-all ${
                            isAssigned
                              ? 'bg-emerald-950/20 border-emerald-500/30 opacity-70 cursor-default'
                              : 'bg-white/5 hover:bg-white/10 active:scale-[0.98] border-white/10 hover:border-white/20'
                          }`}
                        >
                          <div className="min-w-0 pr-1.5">
                            <p className="text-white text-xs font-medium truncate">{c.name}</p>
                            {c.preferred && (
                              <p className="text-amber-400 text-[10px] font-semibold flex items-center gap-0.5">
                                ★ Föredragen
                              </p>
                            )}
                          </div>
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md shrink-0 border ${
                            isAssigned 
                              ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' 
                              : 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                          }`}>
                            {isAssigned ? '✓ Tilldelad' : '+ Välj'}
                          </span>
                        </button>
                      );
                    })}
                    {filteredCrew.length === 0 && (
                      <div className="col-span-full text-center py-8 text-white/40 text-xs">
                        Ingen personal matchade &quot;{crewSearch}&quot;.
                      </div>
                    )}
                  </div>
                </div>
              )
            )}

          </div>
        </div>

        {/* Footer */}
        <div className="p-4 md:p-5 border-t border-white/10 bg-black/20 flex gap-3 shrink-0">
          {isAppointment && onDeleteMeeting && (
            <button
              onClick={() => {
                if (confirm('Är du säker på att du vill ta bort detta möte?')) {
                  onClose();
                  onDeleteMeeting(func.realId || func.id);
                }
              }}
              className="px-5 py-3 bg-red-600/20 border border-red-500/30 hover:bg-red-600/40 active:scale-95 rounded-xl text-red-200 text-sm font-semibold transition-all"
            >
              Ta bort möte
            </button>
          )}
          <button 
            onClick={onClose}
            className="flex-1 py-3 bg-white/10 hover:bg-white/20 active:scale-[0.98] transition-all rounded-xl text-white text-base font-semibold tracking-wide border border-white/5"
          >
            Stäng
          </button>
        </div>
      </div>
    </div>
  );
}

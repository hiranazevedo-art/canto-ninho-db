// Funções de sincronização usadas pela PWA e pela API de dados.
(function () {
  'use strict';
  const collections = ['birds', 'food', 'feedings', 'feedingPreferences', 'couples', 'seasons', 'attempts', 'nests',
    'eggs', 'chicks', 'tasks', 'health', 'trips', 'events', 'stock', 'movements', 'expenses',
    'revenues', 'facilities', 'transfers', 'documents', 'knowledge', 'pedigreeBirds', 'tournaments', 'rings', 'ringLots', 'audit'];
  const recordMap = rows => new Map((rows || []).map(row => [row.id, row]));
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const field = (record, key) => Object.hasOwn(record || {}, key) ? record[key] : null;
  const normalizeRing = value => String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const same = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) || Array.isArray(b)) {
      return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
        a.every((item, index) => same(item, b[index]));
    }
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
      keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
  };

  function differences(base, next) {
    const changes = [];
    for (const collection of collections) {
      const previous = recordMap(base[collection]);
      const current = recordMap(next[collection]);
      for (const [id, value] of current) {
        if (!same(previous.get(id), value)) changes.push({ collection, id, value });
      }
      if (collection === 'audit') continue;
      for (const id of previous.keys()) {
        if (!current.has(id)) changes.push({ collection, id, value: null });
      }
    }
    const settings = new Set([...Object.keys(base.settings || {}), ...Object.keys(next.settings || {})]);
    for (const id of settings) {
      const value = field(next.settings, id);
      if (!same(field(base.settings, id), value)) changes.push({ collection: 'settings', id, value });
    }
    return changes;
  }

  function validChanges(changes) {
    return Array.isArray(changes) && changes.length > 0 && changes.length <= 12000 &&
      changes.every(change => {
        if (!object(change) || typeof change.id !== 'string' || !change.id || change.id.length > 256 ||
          !Object.hasOwn(change, 'value')) return false;
        if (change.collection === 'settings') return !['__proto__', 'prototype', 'constructor'].includes(change.id);
        return collections.includes(change.collection) &&
          (change.value === null ? change.collection !== 'audit' :
            object(change.value) && change.value.id === change.id);
      });
  }

  function apply(base, changes) {
    const result = { ...base, settings: { ...base.settings } };
    const touched = new Map();
    for (const { collection, id, value } of changes) {
      if (collection === 'settings') {
        if (value === null) delete result.settings[id];
        else result.settings[id] = value;
        continue;
      }
      if (!touched.has(collection)) touched.set(collection, recordMap(base[collection]));
      const records = touched.get(collection);
      if (value === null) records.delete(id);
      else records.set(id, value);
    }
    for (const [collection, records] of touched) {
      const rows = [...records.values()];
      result[collection] = collection === 'audit'
        ? rows.sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))).slice(-1500)
        : rows;
    }
    return result;
  }

  const links = {
    birds: { sourceChick: 'chicks' },
    rings: { lotId:'ringLots', chick:'chicks', female:'birds' },
    seasons: { couple: 'couples' },
    attempts: { couple: 'couples', season: 'seasons', facility: 'facilities' },
    nests: { attempt: 'attempts' },
    eggs: { nest: 'nests' },
    chicks: { egg: 'eggs', nest: 'nests', couple: 'couples', plantelBirdId: 'birds' },
    feedings: { bird: 'birds', food: 'food' },
    feedingPreferences: { bird: 'birds', feeder: 'food', vitaminHolder: 'food' },
    tasks: { bird: 'birds', facility: 'facilities' },
    documents: { bird: 'birds' },
    events: { bird: 'birds', sourceNest: 'nests', sourceChick: 'chicks' },
    health: { bird: 'birds' },
    trips: { bird: 'birds' },
    transfers: { bird: 'birds', facility: 'facilities' },
    movements: { stock: 'stock', saleId: 'revenues' },
    facilities: { cageStockId: 'stock', cageSaleId: 'revenues' },
    expenses: { birdAcquisitionId: 'birds' }
  };

  function references(collection, row) {
    if (!row || !object(row)) return [];
    const fields = Object.entries(links[collection] || {});
    if (row.couple && !links[collection]?.couple && collection !== 'audit') fields.push(['couple', 'couples']);
    if (['birds', 'pedigreeBirds', 'couples'].includes(collection)) {
      for (const key of collection === 'couples' ? ['male', 'female'] : ['father', 'mother']) {
        fields.push([key, String(row[key] || '').startsWith('ancestral_') ? 'pedigreeBirds' : 'birds']);
      }
    }
    if (collection === 'revenues') {
      if (row.kind === 'bird') fields.push(['itemId', 'birds']);
      if (row.kind === 'cage') fields.push(['itemId', 'stock'], ['cageFacilityIds', 'facilities']);
    }
    return fields.flatMap(([key, target]) => [row[key]].flat().filter(Boolean)
      .map(id => target + ':' + id));
  }

  function dependencyIndex(data) {
    const index = new Map();
    for (const collection of collections) {
      for (const row of data[collection] || []) {
        for (const ref of new Set(references(collection, row).map(ref => ref.toLowerCase()))) {
          if (!index.has(ref)) index.set(ref, []);
          index.get(ref).push({ collection, row });
        }
      }
    }
    return index;
  }

  function coupleDependents(data, id, index = dependencyIndex(data)) {
    const pending = ['couples:' + id.toLowerCase()];
    const visited = new Set(pending);
    const dependents = [];
    for (const parent of pending) {
      for (const entry of index.get(parent) || []) {
        const key = entry.collection + ':' + entry.row.id.toLowerCase();
        if (visited.has(key)) continue;
        visited.add(key);
        pending.push(key);
        dependents.push(entry);
      }
    }
    return dependents;
  }

  function coupleDependencyMessage(dependents) {
    if (!dependents.length) return '';
    const labels = { seasons: 'temporadas', attempts: 'tentativas', nests: 'ninhadas',
      eggs: 'ovos', chicks: 'filhotes', birds: 'fichas do Plantel', events: 'eventos da Agenda' };
    const groups = new Map();
    for (const { collection, row } of dependents) {
      const label = labels[collection] || 'outros registros vinculados';
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(row.name || row.title || row.ring || row.start || row.date || row.id);
    }
    const summary = [...groups].map(([label, names]) =>
      names.length + ' ' + label + ' (' + names.slice(0, 3).join(', ') + (names.length > 3 ? ', …' : '') + ')');
    return 'Exclusão bloqueada. Confira os registros vinculados: ' + summary.join(', ') + '.';
  }

  const reproductionTargets = {
    couples: 'casal', seasons: 'temporada', attempts: 'tentativa',
    nests: 'ninhada', eggs: 'ovo', chicks: 'filhote'
  };

  function reproductionIssues(previous, next) {
    const old = previous || {};
    const key = (collection, row) => collection + ':' + String(row.id).toLowerCase();
    const targets = data => new Set(Object.keys(reproductionTargets)
      .flatMap(collection => (data[collection] || []).map(row => key(collection, row))));
    const before = targets(old), after = targets(next);
    const retained = recordMap(next.couples);
    const issues = [];
    const removed = (old.couples || []).filter(row => !retained.has(row.id));
    if (removed.length) {
      const oldIndex = dependencyIndex(old);
      for (const couple of removed) {
        // A remoção simultânea dos dependentes não autoriza apagar o histórico do casal.
        const label = coupleDependencyMessage(coupleDependents(old, couple.id, oldIndex));
        if (label) issues.push({ collection: 'couples', id: couple.id, label, reason: 'couple-link' });
      }
    }
    for (const collection of collections) {
      if (collection === 'audit') continue;
      const rows = recordMap(old[collection]);
      for (const row of next[collection] || []) {
        const formerRefs = new Set(references(collection, rows.get(row.id)).map(ref => ref.toLowerCase()));
        for (const target of new Set(references(collection, row).map(ref => ref.toLowerCase()))) {
          const targetCollection = target.split(':', 1)[0];
          if (!Object.hasOwn(reproductionTargets, targetCollection) || after.has(target)) continue;
          // Vínculos legados já incompletos podem ser mantidos enquanto forem revisados.
          if (!before.has(target) && formerRefs.has(target)) continue;
          const label = 'O registro ' + (row.name || row.title || row.ring || row.id) +
            ' faz referência a ' + reproductionTargets[targetCollection] + ' ausente. Confira a Reprodução.';
          issues.push({ collection, id: row.id, target, label,
            reason: targetCollection === 'couples' ? 'couple-link' : 'reproduction-link' });
        }
      }
    }
    return issues;
  }

  function merge(base, local, remote) {
    const key = change => change.collection + ':' + change.id;
    const remoteEdits = new Map(differences(base, remote).map(change => [key(change), change]));
    const baseRows = new Map(collections.map(collection => [collection, recordMap(base[collection])]));
    const organization = new Map();
    const localKeys = new Map(differences(base, local).map(change => [key(change), change]));
    const remoteDeletes = new Set([...remoteEdits.values()].filter(change => change.value === null).map(key));
    for (const change of remoteEdits.values()) {
      if (change.collection === 'settings') continue;
      const previous = baseRows.get(change.collection).get(change.id);
      for (const ref of references(change.collection, change.value)) {
        if (!references(change.collection, previous).includes(ref)) organization.set(ref, change);
      }
    }

    const changes = [], conflicts = [];
    const localChanges = [...localKeys.values()];
    const localDeletes = new Set(localChanges.filter(change => change.value === null).map(key));
    for (const change of localChanges) {
      const id = key(change);
      const other = remoteEdits.get(id);
      if (other && same(other.value, change.value)) continue;
      const previous = baseRows.get(change.collection)?.get(change.id);
      const refs = references(change.collection, change.value);
      const strongDependencies = ['birds', 'pedigreeBirds', 'couples', 'chicks', 'transfers', 'revenues', 'movements', 'facilities'];
      const physicalCollections = ['revenues', 'transfers', 'facilities', 'movements'];
      const sharedPhysicalAsset = physicalCollections.includes(change.collection) &&
        [...refs, ...references(change.collection, previous)].some(ref => {
          const concurrent = organization.get(ref);
          return concurrent && !localDeletes.has(key(concurrent)) &&
            physicalCollections.includes(concurrent.collection);
        });
      const dependsOnEdit = refs.some(ref => remoteDeletes.has(ref) ||
        strongDependencies.includes(change.collection) && remoteEdits.has(ref) &&
        !same(localKeys.get(ref)?.value, remoteEdits.get(ref).value));
      const dependentWhileDeleting = change.value === null && organization.has(id) && !localDeletes.has(key(organization.get(id)));
      if (change.collection === 'couples' && change.value === null && dependentWhileDeleting) {
        conflicts.push({ ...change, label: coupleDependencyMessage(coupleDependents(remote, change.id)) });
      } else if (other || dependsOnEdit || dependentWhileDeleting || sharedPhysicalAsset) {
        conflicts.push({ ...change, label: (change.value || previous)?.name ||
          (change.value || previous)?.ring || (change.value || previous)?.title || change.id });
      } else {
        changes.push(change);
      }
    }
    const result = apply(remote, changes);
    for (const collection of ['birds', 'pedigreeBirds']) {
      const edited = new Set(changes.filter(change => change.collection === collection).map(change => change.id));
      const rings = new Map();
      for (const bird of result[collection] || []) {
        const ring = normalizeRing(bird.ring);
        if (!ring) continue;
        const existing = rings.get(ring);
        if (existing && (edited.has(existing) || edited.has(bird.id))) {
          conflicts.push({ collection, id: bird.id, label: 'Anilha em duplicidade: ' + bird.ring });
        }
        rings.set(ring, bird.id);
      }
    }
    for(const issue of integrityIssues(remote,result)){
      if(!['egg-outcome','feeding-period','cage-overlap','couple-link','reproduction-link','management-integrity'].includes(issue.reason))continue;
      const change=localKeys.get(key(issue)) || (issue.target &&
        localChanges.find(edit => edit.value === null && key(edit).toLowerCase() === issue.target));
      if(change&&!conflicts.some(existing=>key(existing)===key(change)))
        conflicts.push({...change,label:issue.label});
    }
    return { changes, result, conflicts };
  }

  const cageKinds = [
      ['INDIVIDUAL', /\bindividua(?:l|is)\b/], ['TRANSPORTE', /\btransporte\b/],
      ['VOADEIRA', /\bvoadeiras?\b/], ['CAMPEADA', /\bcampeadas?\b/],
      ['REPRODUÇÃO', /\breproducao\b/], ['VIVEIRO', /\bviveiros?\b/]
  ];
  function cageKind(unit, productName, useDeclared = true) {
    if (String(unit?.type || '').trim().toUpperCase() !== 'GAIOLA') return '';
    if (useDeclared && (unit.cageType === 'OUTRO' || cageKinds.some(([key]) => key === unit.cageType))) {
      return unit.cageType;
    }
    const infer = value => {
      const name = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return cageKinds.find(([, pattern]) => pattern.test(name))?.[0];
    };
    return infer(productName) || infer(unit.name) || 'OUTRO';
  }

  function transferOverlaps(a, b) {
    return (!a.end || !a.start || a.start < a.end) &&
      (!b.end || !b.start || b.start < b.end) &&
      (!a.end || !b.start || b.start < a.end) &&
      (!b.end || !a.start || a.start < b.end);
  }

  function cageConflicts(data) {
    const normalizeId = value => String(value || '').toLowerCase();
    const cages = new Set((data.facilities || [])
      .filter(unit => String(unit.type || '').trim().toUpperCase() === 'GAIOLA')
      .map(unit => normalizeId(unit.id)));
    const grouped = new Map();
    for (const row of data.transfers || []) {
      const unit = normalizeId(row.facility);
      if (!cages.has(unit)) continue;
      if (!grouped.has(unit)) grouped.set(unit, []);
      grouped.get(unit).push(row);
    }
    const conflicts = new Map();
    for (const [unit, rows] of grouped) {
      rows.sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          const a = rows[i], b = rows[j];
          if (a.end && b.start && b.start >= a.end) break;
          if (transferOverlaps(a, b)) conflicts.set(JSON.stringify([unit, ...[a.id, b.id].sort()]), [a, b]);
        }
      }
    }
    return conflicts;
  }

  function integrityIssues(previous, next) {
    function indexes(data) {
      const result = new Map();
      const add = (kind, value, collection, row, identity = row.id) => {
        if (!value) return;
        const key = kind + ':' + value;
        if (!result.has(key)) result.set(key, new Map());
        result.get(key).set(identity, { collection, id: row.id, label: value });
      };
      const birds = recordMap(data.birds), chicks = recordMap(data.chicks);
      const bySource = new Map([...birds.values()].filter(bird => bird.sourceChick).map(bird => [bird.sourceChick, bird]));
      for (const bird of birds.values()) add('ring', normalizeRing(bird.ring), 'birds', bird, 'bird:' + bird.id);
      for (const chick of chicks.values()) {
        const linked = birds.get(chick.plantelBirdId) || bySource.get(chick.id);
        add('ring', normalizeRing(chick.ring), 'chicks', chick, linked ? 'bird:' + linked.id : 'chick:' + chick.id);
        add('egg', String(chick.egg || '').toLowerCase(), 'chicks', chick);
        if (chick.plantelBirdId) add('plantel', chick.plantelBirdId, 'chicks', chick);
      }
      for (const bird of birds.values()) {
        if (chicks.has(bird.sourceChick)) add('source', bird.sourceChick, 'birds', bird);
      }
      for (const ancestor of recordMap(data.pedigreeBirds).values()) {
        add('ancestor', normalizeRing(ancestor.ring), 'pedigreeBirds', ancestor);
      }
      return result;
    }
    const old = indexes(previous || {}), updated = indexes(next);
    const issues = [...reproductionIssues(previous, next), ...managementIssues(previous,next)];
    for (const [key, group] of updated) {
      if (group.size < 2 || [...group.keys()].every(id => old.get(key)?.has(id))) continue;
      const kind = key.split(':', 1)[0];
      const descriptions = {
        ring: 'Anilha em duplicidade', ancestor: 'Anilha em duplicidade',
        egg: 'Mais de um filhote vinculado ao mesmo ovo',
        plantel: 'Mais de um filhote vinculado à mesma ave do Plantel',
        source: 'Mais de uma ave no Plantel vinculada ao mesmo filhote'
      };
      for (const member of group.values()) {
        issues.push({ ...member, reason: 'integrity',
          label: descriptions[kind] + (kind === 'ring' || kind === 'ancestor' ? ': ' + member.label : '') });
      }
    }
    const unhatched = data => new Map((data.eggs || []).filter(egg=>egg.status==='NÃO ECLODIDO')
      .map(egg=>[String(egg.id).toLowerCase(),egg]));
    const before = unhatched(previous || {}), after = unhatched(next);
    const previousChicks = recordMap(previous?.chicks);
    for(const chick of next.chicks || []){
      const link = String(chick.egg || '').toLowerCase();
      const egg = after.get(link);
      if(!egg||before.has(link)&&String(previousChicks.get(chick.id)?.egg || '').toLowerCase()===link)continue;
      const label='Ovo marcado como não eclodido com filhote vinculado';
      issues.push({collection:'eggs',id:egg.id,label,reason:'egg-outcome'},
        {collection:'chicks',id:chick.id,label,reason:'egg-outcome'});
    }
    const periods=(next.feedingPreferences || []).slice().sort((a,b)=>String(a.start).localeCompare(String(b.start)));
    const latestEndByBird=new Map();
    for(const row of periods){
      if(typeof row.bird!=='string'||!row.bird||typeof row.start!=='string'||typeof row.end!=='string')continue;
      const bird=row.bird.toLowerCase(), latest=latestEndByBird.get(bird);
      if(latest&&latest.end>=row.start){
        for(const period of [latest,row])issues.push({collection:'feedingPreferences',id:period.id,
          reason:'feeding-period',label:'Há observações com períodos sobrepostos para a mesma ave'});
      }
      if(!latest||row.end>latest.end)latestEndByBird.set(bird,row);
    }
    const priorOccupations = cageConflicts(previous || {});
    for (const [key, rows] of cageConflicts(next)) {
      if (priorOccupations.has(key)) continue;
      for (const row of rows) issues.push({collection:'transfers',id:row.id,reason:'cage-overlap',
        label:'Esta gaiola já tem uma ocupação no período informado.'});
    }
    return issues;
  }

  const reviewFields = {
    birds: ['name', 'notes', 'condition'],
    pedigreeBirds: ['name', 'breeder'],
    food: ['name', 'notes', 'composition'],
    tasks: ['notes'], health: ['notes', 'description'], events: ['notes', 'title'],
    documents: ['notes', 'name'], knowledge: ['name', 'notes']
  };


  function reviewConflicts(base, local, remote) {
    const conflicts = merge(base, local, remote).conflicts;
    return conflicts.map(({collection,id,label}) => {
      const fields = Object.hasOwn(reviewFields, collection) ? reviewFields[collection] : null;
      if (!fields) return null;
      const rows = [base, local, remote].map(data => recordMap(data[collection]).get(id));
      if (rows.some(row => !row)) return null;
      const [before, here, there] = rows;
      const changed = [...new Set(rows.flatMap(Object.keys))].filter(key =>
        key !== 'updatedAt' && (!same(before[key],here[key]) || !same(before[key],there[key])));
      if (!changed.length || changed.some(key => !fields.includes(key))) return null;
      if (same(before,here) || same(before,there)) return null;
      return {collection,id,label,fields:changed,before,here,there};
    });
  }

  function resolveConflicts(base, local, remote, choices) {
    const review = reviewConflicts(base, local, remote);
    if (!review.length || review.length !== choices.length || review.some((row,index) =>
      !row || !['local','remote'].includes(choices[index]))) return null;
    const reverted = apply(local, review.map(({collection,id,before}) => ({collection,id,value:before})));
    const merged = merge(base,reverted,remote);
    if (merged.conflicts.length) return null;
    const selected = review.flatMap(({collection,id,here},index) =>
      choices[index] === 'local' ? [{collection,id,value:here}] : []);
    const result = apply(merged.result,selected);
    return integrityIssues(remote,result).length ? null : result;
  }

  const ringKey = value => String(value || '').normalize('NFKC').toUpperCase().replace(/\s+/g, '');
  const speciesCode = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g,' ');
  const dateOk = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  function offsetDate(date, days) {
    return dateOk(date) && Number.isInteger(days) ? new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10) : '';
  }
  function pairingPeriod(pair, day) {
    const periods = pair.periods || [];
    return periods.find(period => day >= period.start && day <= period.end) ||
      periods.find(period => day < period.start) || periods.at(-1);
  }
  function pairingStatus(pair, day) {
    const period = pairingPeriod(pair,day);
    if (pair.end) return 'Encerrado';
    if (pair.suspendedAt) return 'Suspenso';
    if (!period) return 'Ativo';
    if (day < period.start) return 'Planejado';
    if (day > period.end) return 'Aguardando renovação';
    return pair.periods.indexOf(period) > 0 ? 'Renovado' : 'Ativo';
  }
  function compatibleRing(ring, { species, female, diameter, creator=false } = {}) {
    return (creator ? ring.kind === 'Própria do criador' : ring.kind !== 'Própria do criador') &&
      ring.status === 'Disponível' && Boolean(species) && speciesCode(ring.species) === speciesCode(species) &&
      (!ring.female || ring.female === female) &&
      (!diameter || Number(String(ring.diameter).replace(',','.')) === Number(String(diameter).replace(',','.')));
  }
  // Espécies domésticas identificadas pelo nome científico (Anexo I da Portaria Ibama 93/1998).
  const domesticSispassSpecies = new Set([
    'nymphicus hollandicus', 'serinus canaria', 'serinus canarius', 'melopsittacus undulatus',
    'taeniopygia guttata', 'chloebia gouldiae', 'erythrura gouldiae'
  ]);
  const birdSpeciesCode = row => speciesCode(row?.scientific || row?.scientificName || row?.species);
  const explicitSispassScope = row => {
    const saved = row?.sispassScope;
    return saved?.species === birdSpeciesCode(row) &&
      ['applies', 'not-applicable', 'review'].includes(saved.status) ? saved.status : '';
  };
  function sispassBirdScope(row) {
    if (!row) return 'review';
    return explicitSispassScope(row) ||
      (domesticSispassSpecies.has(birdSpeciesCode(row)) ? 'not-applicable' :
        row.sispassDeclaredAt || row.sispassEvidence?.confirmedAt ? 'applies' : 'review');
  }
  function sispassChickScope(data) {
    const idKey = value => String(value || '').toLowerCase();
    const index = rows => new Map((rows || []).map(row => [idKey(row.id), row]));
    const birds = index([...(data.pedigreeBirds || []), ...(data.birds || [])]);
    const promoted = new Map((data.birds || []).filter(row => row.sourceChick)
      .map(row => [idKey(row.sourceChick), row]));
    const eggs = index(data.eggs), nests = index(data.nests), attempts = index(data.attempts);
    const seasons = index(data.seasons), couples = index(data.couples);
    return chick => {
      const directLink = birds.get(idKey(chick.plantelBirdId));
      const linked = promoted.get(idKey(chick.id)) ||
        (directLink && (!directLink.sourceChick || idKey(directLink.sourceChick) === idKey(chick.id)) ? directLink : null);
      const linkedScope = sispassBirdScope(linked);
      if (linkedScope !== 'review' || explicitSispassScope(linked)) return linkedScope;
      const nest = nests.get(idKey(eggs.get(idKey(chick.egg))?.nest || chick.nest));
      const attempt = attempts.get(idKey(nest?.attempt));
      const couple = couples.get(idKey(attempt?.couple || seasons.get(idKey(attempt?.season))?.couple || chick.couple));
      const parents = [birds.get(idKey(couple?.male)), birds.get(idKey(couple?.female))];
      const species = new Set([birdSpeciesCode(chick), birdSpeciesCode(linked),
        speciesCode(couple?.species), ...parents.map(birdSpeciesCode)].filter(Boolean));
      const parentScopes = new Set(parents.map(sispassBirdScope).filter(value => value !== 'review'));
      if (species.size > 1 || parentScopes.size > 1 || parents.some(parent => explicitSispassScope(parent) === 'review')) return 'review';
      if (species.size === 1 && domesticSispassSpecies.has([...species][0])) return 'not-applicable';
      if (chick.sispassDeclaredAt) return 'applies';
      if (species.size === 1 && parentScopes.size === 1 && parents.every(Boolean)) return [...parentScopes][0];
      return 'review';
    };
  }
  function managementNotices(data, day) {
    const result = [];
    for (const pair of data.couples || []) {
      const periods = pair.periods || [];
      if (!periods.length || pair.end || pair.suspendedAt) continue;
      for (const period of periods) {
        const add = (date, label, kind) => {
          if (date && date >= period.start) result.push({date,label,kind,id:pair.id,cycle:period.start});
        };
        add(period.start,'Início do pareamento','pair-start');
        for (const days of period.alertDays || [7,3,1]) add(offsetDate(period.end,-days),'Pareamento próximo do encerramento','pair-warning');
        add(period.end,'Encerramento previsto do pareamento','pair-end');
      }
      const final = periods.at(-1);
      if (day > final.end) result.push({date:day,label:'Pareamento vencido · registre uma decisão',kind:'pair-overdue',id:pair.id,cycle:final.start});
    }
    const rules = data.settings?.sispassRules;
    const declared = new Set((data.birds||[]).filter(bird=>bird.sispassDeclaredAt&&bird.sourceChick).map(bird=>bird.sourceChick));
    if (rules?.enabled) {
      const scopeFor = sispassChickScope(data);
      for (const chick of data.chicks || []) {
        if (scopeFor(chick) !== 'applies') continue;
        if (!chick.ringedAt && !chick.ring) {
          const due = offsetDate(chick.date,Number(rules.ringDays));
          if (due) result.push({date:due,label:'Prazo de anilhamento',kind:'sispass-ring',id:chick.id});
        }
        if (!chick.sispassDeclaredAt && !declared.has(chick.id)) {
          const due = offsetDate(chick.date,Number(rules.birthDays));
          if (due) result.push({date:due,label:'Prazo de declaração de nascimento',kind:'sispass-birth',id:chick.id});
        }
      }
    }
    return result;
  }

  function managementIssues(previous,next) {
    const issues = [];
    const oldRings = recordMap(previous?.rings), rings = recordMap(next.rings);
    const oldChicks = recordMap(previous?.chicks), chicks = recordMap(next.chicks);
    const birds = recordMap(next.birds), lots = recordMap(next.ringLots), pairs = recordMap(next.couples);
    const add = (collection,id,label) => issues.push({collection,id,label,reason:'management-integrity'});
    const normalizedRows = collection => new Map((next[collection]||[]).map(row=>[String(row.id).toLowerCase(),row]));
    const origins = Object.fromEntries(['birds','pedigreeBirds','couples','seasons','attempts','nests','eggs'].map(collection=>[collection,normalizedRows(collection)]));
    const resolve = (collection,ref) => origins[collection].get(String(ref||'').toLowerCase());
    const parent = ref => resolve('pedigreeBirds',ref) || resolve('birds',ref);
    const pairFor = chick => {
      const nest = resolve('nests',resolve('eggs',chick?.egg)?.nest || chick?.nest);
      const attempt = resolve('attempts',nest?.attempt);
      return resolve('couples', attempt?.couple || resolve('seasons',attempt?.season)?.couple || chick?.couple);
    };
    const codes = new Set();
    const chickCodes = new Map();
    for (const chick of chicks.values()) for (const raw of [chick.ring,chick.creatorRing]) {
      const code = ringKey(raw);
      if (!code) continue;
      if (!chickCodes.has(code)) chickCodes.set(code,[]);
      chickCodes.get(code).push(chick.id);
    }
    const birdCodes = new Map();
    for (const bird of birds.values()) {
      const code = ringKey(bird.ring);
      if (!code) continue;
      if (!birdCodes.has(code)) birdCodes.set(code,[]);
      birdCodes.get(code).push(bird);
    }
    for (const ring of rings.values()) {
      const code = ringKey(ring.code);
      if (!code || codes.has(code) || !ring.species || !['Disponível','Reservada','Utilizada','Cancelada','Extraviada'].includes(ring.status)) {
        add('rings',ring.id,'Cadastro de anilha inválido ou duplicado.');
      }
      codes.add(code);
      if (ring.lotId && !lots.has(ring.lotId)) add('rings',ring.id,'Lote da anilha ausente.');
      const matching = chickCodes.get(code)||[];
      const usedByBird = (birdCodes.get(code)||[]).some(bird => !ring.chick || bird.sourceChick !== ring.chick);
      if (usedByBird || matching.length > 1 || (ring.chick ? matching[0] !== ring.chick : matching.length)) {
        add('rings',ring.id,'A anilha de estoque já está vinculada a outro registro.');
      }
      if (ring.chick) {
        const chick = chicks.get(ring.chick);
        const creator = ring.kind === 'Própria do criador';
        const linkedId = creator ? chick?.creatorStockRingId : chick?.stockRingId;
        const linkedCode = creator ? chick?.creatorRing : chick?.ring;
        if (ring.status !== 'Utilizada' || linkedId !== ring.id || ringKey(linkedCode) !== code ||
            !dateOk(ring.usedAt) || ring.usedAt < chick?.date) add('rings',ring.id,'Vínculo ou data de utilização da anilha inválidos.');
        const former = oldRings.get(ring.id);
        const pair = pairFor(chick), female = parent(pair?.female);
        const priorStatus = former && former.chick !== ring.chick ? former.status : 'Disponível';
        if (!pair || ring.pairId !== pair.id ||
            !compatibleRing({...ring,status:priorStatus},
              {species:female?.scientific,female:female?.id,diameter:creator?undefined:chick?.ringDiameter,creator}))
          add('rings',ring.id,'A anilha não estava disponível ou é incompatível com o casal do filhote.');
      } else if (ring.status === 'Utilizada') add('rings',ring.id,'Informe o filhote antes de registrar a utilização.');
    }
    for (const chick of chicks.values()) {
      if ((chick.creatorStockRingId || chick.creatorRing) &&
          (rings.get(chick.creatorStockRingId)?.chick !== chick.id || rings.get(chick.creatorStockRingId)?.kind !== 'Própria do criador'))
        add('chicks',chick.id,'Vínculo da anilha do criador incompleto.');
      if (chick.stockRingId && rings.get(chick.stockRingId)?.chick !== chick.id) add('chicks',chick.id,'Vínculo de anilha do filhote incompleto.');
      if (oldChicks.get(chick.id)?.stockRingId && !chick.stockRingId && chick.ring) add('chicks',chick.id,'Registre a correção do vínculo da anilha.');
    }
    for (const ring of oldRings.values()) if (!rings.has(ring.id)) add('rings',ring.id,'Use a situação da anilha para preservar o registro.');
    const oldPairs = recordMap(previous?.couples);
    const oldAncestors = new Map((previous?.pedigreeBirds||[]).map(row=>[String(row.id).toLowerCase(),row]));
    const isExternal = ref => String(ref||'').toLowerCase().startsWith('ancestral_') ||
      resolve('pedigreeBirds',ref) || oldAncestors.has(String(ref).toLowerCase());
    const plantelCodes = new Set([...birds.values()].map(row => ringKey(row.ring)));
    const oldPlantelCodes = new Set((previous?.birds||[]).map(row => ringKey(row.ring)));
    const oldPlantelIds = new Set((previous?.birds||[]).map(row => String(row.id).toLowerCase()));
    const maleSex = new Set(['m','macho']), femaleSex = new Set(['f','femea']);
    for (const pair of pairs.values()) {
      const former = oldPairs.get(pair.id);
      const male = parent(pair.male), female = parent(pair.female);
      const external = [pair.male,pair.female].filter(isExternal);
      if (former && [former.male,former.female].some(isExternal) &&
          ['male','female'].some(key=>String(former[key]).toLowerCase()!==String(pair[key]).toLowerCase())) {
        add('couples',pair.id,'Os reprodutores do cruzamento externo devem ser preservados.');
      }
      if (external.length) {
        const ref = external[0], ancestor = resolve('pedigreeBirds',ref);
        const before = oldAncestors.get(String(ref).toLowerCase());
        const code = ringKey(ancestor?.ring);
        const localRef = ref===pair.male?pair.female:pair.male;
        const local = resolve('birds',localRef);
        const changed = !same(former,pair) || !same(before,ancestor) ||
          !local && oldPlantelIds.has(String(localRef).toLowerCase()) ||
          plantelCodes.has(code) && !oldPlantelCodes.has(code);
        if (changed && (external.length !== 1 || !ancestor || !code || plantelCodes.has(code) ||
            ![ancestor.name,ancestor.breeder,ancestor.scientific].every(value=>typeof value==='string'&&value.trim()) ||
            !local || !maleSex.has(speciesCode(male?.sex)) || !femaleSex.has(speciesCode(female?.sex)) ||
            !speciesCode(male?.scientific) || speciesCode(male.scientific)!==speciesCode(female?.scientific))) {
          add('couples',pair.id,'Informe uma ave do Plantel e uma de outro criadouro, com sexos opostos, mesma espécie e identificação completa.');
        }
      }
      if (!pair.periods?.length || same(former,pair)) continue;
      if (!male || !female || male.id===female.id || !speciesCode(male.scientific) ||
          speciesCode(male.scientific)!==speciesCode(female.scientific) ||
          pair.periods.some((period,index) => !dateOk(period.start) || !dateOk(period.end) ||
            period.end < period.start || index > 0 && period.start <= pair.periods[index-1].end)) {
        add('couples',pair.id,'Revise identificação, espécie e datas do pareamento.');
      }
    }
    const oldStock = recordMap(previous?.stock);
    const productKey = row=>JSON.stringify([speciesCode(row.category),speciesCode(row.name)]);
    const oldProducts = new Map();
    for(const row of oldStock.values()){
      const key=productKey(row);
      if(!oldProducts.has(key))oldProducts.set(key,new Set());
      oldProducts.get(key).add(row.id);
    }
    const products = new Map();
    for(const row of next.stock||[]){
      const key=productKey(row);
      if(!products.has(key))products.set(key,[]);
      products.get(key).push(row);
    }
    if(previous) for(const [key,rows] of products){
      if(rows.length<2)continue;
      for(const row of rows)if(!oldProducts.get(key)?.has(row.id))
        add('stock',row.id,'O produto já está cadastrado. Registre a compra no estoque existente.');
    }
    for (const row of next.stock || []) {
      if (!same(oldStock.get(row.id),row) && row.quantity!==undefined && (!Number.isFinite(Number(row.quantity)) || Number(row.quantity)<0))
        add('stock',row.id,'O saldo do produto não pode ser negativo.');
    }
    return issues;
  }

  globalThis.CantoSync = { same, differences, validChanges, apply, merge, collections, integrityIssues,
    cageKind, transferOverlaps, reviewConflicts, resolveConflicts, coupleDependents, coupleDependencyMessage, reproductionIssues, ringKey, speciesCode, dateOk, offsetDate, pairingPeriod, pairingStatus, compatibleRing, birdSpeciesCode, sispassBirdScope, sispassChickScope, managementNotices, managementIssues };
})();

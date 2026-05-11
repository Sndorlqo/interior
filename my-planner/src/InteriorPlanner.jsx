import React, { useMemo, useRef, useState } from 'react';

const STORAGE_NAME_REGEX = /수납|장|캐비닛|옷장|closet|수납장|수납함|책장|선반|드레스|리빙박스/i;

const overlapArea = (a, b) => {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
};

const getRoomForItemCenter = (item, roomList) => {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  return roomList.find((r) => cx >= r.x && cx <= r.x + r.width && cy >= r.y && cy <= r.y + r.height) || null;
};

const itemsInRoom = (items, r) =>
  items.filter((it) => {
    const cx = it.x + it.width / 2;
    const cy = it.y + it.height / 2;
    return cx >= r.x && cx <= r.x + r.width && cy >= r.y && cy <= r.y + r.height;
  });

/** 0–100: 중앙 동선 구역을 가구가 덜 막을수록 높음 */
const scoreCirculation = (items, roomList) => {
  if (roomList.length === 0) return 0;
  let sum = 0;
  roomList.forEach((r) => {
    const list = itemsInRoom(items, r);
    const coreW = r.width * 0.42;
    const coreH = r.height * 0.42;
    const coreX = r.x + (r.width - coreW) / 2;
    const coreY = r.y + (r.height - coreH) / 2;
    const core = { x: coreX, y: coreY, width: coreW, height: coreH };
    const coreArea = coreW * coreH;
    let occ = 0;
    list.forEach((it) => {
      occ += overlapArea(it, core) / Math.max(1, coreArea);
    });
    const penalty = Math.min(95, occ * 55);
    sum += Math.max(5, 100 - penalty);
  });
  return sum / roomList.length;
};

/** 0–100: 방 상단을 창(채광) 구역으로 가정, 낮은 가구·낮은 차단 선호 */
const scoreDaylight = (items, roomList) => {
  if (roomList.length === 0) return 0;
  let sum = 0;
  roomList.forEach((r) => {
    const list = itemsInRoom(items, r);
    const brightDepth = r.height * 0.22;
    const brightBottom = r.y + brightDepth;
    let s = 88;
    list.forEach((it) => {
      const touchesBright = it.y < brightBottom && it.y + it.height > r.y + 4;
      if (!touchesBright) return;
      if (it.height > r.height * 0.34) s -= 16;
      else if (it.height < r.height * 0.18) s += 6;
    });
    sum += Math.max(8, Math.min(100, s));
  });
  return sum / roomList.length;
};

/** 0–100: 이름상 수납 가구는 벽·코너에 가까울수록 높음 */
const scoreStorage = (items, roomList) => {
  const storageItems = items.filter((it) => STORAGE_NAME_REGEX.test(it.name));
  if (storageItems.length === 0) return 78;
  let acc = 0;
  storageItems.forEach((it) => {
    const r = getRoomForItemCenter(it, roomList);
    if (!r) {
      acc += 45;
      return;
    }
    const cx = it.x + it.width / 2;
    const cy = it.y + it.height / 2;
    const dWall = Math.min(cx - r.x, r.x + r.width - cx, cy - r.y, r.y + r.height - cy);
    const maxD = Math.max(40, Math.min(r.width, r.height) * 0.45);
    acc += Math.max(0, Math.min(100, (1 - Math.min(dWall, maxD) / maxD) * 100));
  });
  return acc / storageItems.length;
};

/** 0–100: 적정 면적 점유 + 가구 간 겹침 페널티 */
const scoreSpaceUtilization = (items, roomList) => {
  const totalRoomArea = roomList.reduce((s, r) => s + r.width * r.height, 0);
  if (totalRoomArea <= 0) return 0;
  let furnArea = 0;
  items.forEach((it) => {
    const r = getRoomForItemCenter(it, roomList);
    if (r) furnArea += it.width * it.height;
  });
  const ratio = furnArea / totalRoomArea;
  const ideal = 0.4;
  let u = 100 - Math.min(55, Math.abs(ratio - ideal) * 130);
  let overlapFurn = 0;
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const ri = getRoomForItemCenter(items[i], roomList);
      const rj = getRoomForItemCenter(items[j], roomList);
      if (ri && rj && ri.id === rj.id) {
        overlapFurn += overlapArea(items[i], items[j]);
      }
    }
  }
  u -= Math.min(45, (overlapFurn / Math.max(1, furnArea)) * 50);
  return Math.max(5, Math.min(100, u));
};

const scoreLayoutMetrics = (items, roomList) => {
  const circulation = scoreCirculation(items, roomList);
  const daylight = scoreDaylight(items, roomList);
  const storage = scoreStorage(items, roomList);
  const utilization = scoreSpaceUtilization(items, roomList);
  const weights = { circulation: 0.28, daylight: 0.26, storage: 0.22, utilization: 0.24 };
  const total =
    circulation * weights.circulation +
    daylight * weights.daylight +
    storage * weights.storage +
    utilization * weights.utilization;
  return {
    circulation: Math.round(circulation),
    daylight: Math.round(daylight),
    storage: Math.round(storage),
    utilization: Math.round(utilization),
    total: Math.round(total * 10) / 10,
  };
};

/** 평면도식 이중선 창문 표기 */
const WindowDoubleLines = ({ w }) => {
  const s = w.start;
  const e = w.end;
  const dx = e.x - s.x;
  const dy = e.y - s.y;
  const len = Math.hypot(dx, dy) || 1;
  const ox = (-dy / len) * 3;
  const oy = (dx / len) * 3;
  return (
    <g>
      <line
        x1={s.x + ox}
        y1={s.y + oy}
        x2={e.x + ox}
        y2={e.y + oy}
        stroke="#0369a1"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <line
        x1={s.x - ox}
        y1={s.y - oy}
        x2={e.x - ox}
        y2={e.y - oy}
        stroke="#7dd3fc"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </g>
  );
};

const InteriorPlanner = () => {
  const room = { width: 900, height: 560 };
  const gridSize = 20;
  const [tool, setTool] = useState('wall');
  const [walls, setWalls] = useState([]);
  const [windows, setWindows] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [history, setHistory] = useState([]);
  const [lineStart, setLineStart] = useState(null);
  const [windowLineStart, setWindowLineStart] = useState(null);
  const [draftRoom, setDraftRoom] = useState(null);
  const [isDraggingRoom, setIsDraggingRoom] = useState(false);
  const [activeTab, setActiveTab] = useState('editor');
  const [furnitureTypeInput, setFurnitureTypeInput] = useState('가구');
  const [furnitureColorInput, setFurnitureColorInput] = useState('#93c5fd');
  const [placedFurniture, setPlacedFurniture] = useState([]);
  const [isDraggingFurniture, setIsDraggingFurniture] = useState(false);
  const [draftFurniture, setDraftFurniture] = useState(null);
  const [selectedFurnitureId, setSelectedFurnitureId] = useState(null);
  const [furnitureInteraction, setFurnitureInteraction] = useState(null);
  const [aiRecommendations, setAiRecommendations] = useState([]);
  const [previewAiId, setPreviewAiId] = useState(null);
  const nextIdRef = useRef(Date.now());

  const snap = (value) => Math.round(value / gridSize) * gridSize;

  const getPoint = (evt) => {
    const rect = evt.currentTarget.getBoundingClientRect();
    const x = snap(evt.clientX - rect.left);
    const y = snap(evt.clientY - rect.top);
    return {
      x: Math.max(0, Math.min(room.width, x)),
      y: Math.max(0, Math.min(room.height, y)),
    };
  };

  const saveSnapshot = () => {
    setHistory((prev) => [
      ...prev,
      {
        walls: JSON.parse(JSON.stringify(walls)),
        windows: JSON.parse(JSON.stringify(windows)),
        rooms: JSON.parse(JSON.stringify(rooms)),
      },
    ]);
  };

  const handleCanvasClick = (evt) => {
    if (tool === 'room') return;
    const point = getPoint(evt);

    if (tool === 'wall') {
      if (!lineStart) {
        setLineStart(point);
        return;
      }
      if (lineStart.x === point.x && lineStart.y === point.y) return;
      saveSnapshot();
      setWalls((prev) => [...prev, { id: Date.now(), start: lineStart, end: point }]);
      setLineStart(null);
      return;
    }

    if (tool === 'window') {
      if (!windowLineStart) {
        setWindowLineStart(point);
        return;
      }
      if (windowLineStart.x === point.x && windowLineStart.y === point.y) return;
      saveSnapshot();
      setWindows((prev) => [...prev, { id: Date.now(), start: windowLineStart, end: point }]);
      setWindowLineStart(null);
    }
  };

  const handleMouseDown = (evt) => {
    if (tool !== 'room') return;
    setLineStart(null);
    setWindowLineStart(null);
    const point = getPoint(evt);
    setIsDraggingRoom(true);
    setDraftRoom({ start: point, end: point });
  };

  const handleMouseMove = (evt) => {
    if (!isDraggingRoom || tool !== 'room') return;
    const point = getPoint(evt);
    setDraftRoom((prev) => (prev ? { ...prev, end: point } : null));
  };

  const handleMouseUp = () => {
    if (!isDraggingRoom || !draftRoom) {
      setIsDraggingRoom(false);
      return;
    }

    const x = Math.min(draftRoom.start.x, draftRoom.end.x);
    const y = Math.min(draftRoom.start.y, draftRoom.end.y);
    const width = Math.abs(draftRoom.start.x - draftRoom.end.x);
    const height = Math.abs(draftRoom.start.y - draftRoom.end.y);

    if (width >= gridSize && height >= gridSize) {
      saveSnapshot();
      setRooms((prev) => [...prev, { id: Date.now(), x, y, width, height }]);
    }

    setDraftRoom(null);
    setIsDraggingRoom(false);
  };

  const undo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    setWalls(last.walls);
    setWindows(last.windows || []);
    setRooms(last.rooms);
    setHistory((prev) => prev.slice(0, -1));
    setLineStart(null);
    setWindowLineStart(null);
    setDraftRoom(null);
  };

  const resetAll = () => {
    saveSnapshot();
    setWalls([]);
    setWindows([]);
    setRooms([]);
    setLineStart(null);
    setWindowLineStart(null);
    setDraftRoom(null);
  };

  const stats = useMemo(
    () => ({
      wallCount: walls.length,
      windowCount: windows.length,
      roomCount: rooms.length,
      totalArea: rooms.reduce((sum, r) => sum + (r.width * r.height) / 10000, 0),
    }),
    [walls, windows, rooms],
  );

  const currentDraftRect =
    draftRoom &&
    ({
      x: Math.min(draftRoom.start.x, draftRoom.end.x),
      y: Math.min(draftRoom.start.y, draftRoom.end.y),
      width: Math.abs(draftRoom.start.x - draftRoom.end.x),
      height: Math.abs(draftRoom.start.y - draftRoom.end.y),
    });

  const isPlanCompleted = stats.wallCount > 0 && stats.roomCount > 0;

  const openNextTab = () => {
    if (!isPlanCompleted) return;
    setActiveTab('next');
  };

  const getRectFromDraft = (draft) => {
    if (!draft) return null;
    return {
      x: Math.min(draft.start.x, draft.end.x),
      y: Math.min(draft.start.y, draft.end.y),
      width: Math.abs(draft.start.x - draft.end.x),
      height: Math.abs(draft.start.y - draft.end.y),
    };
  };

  const addFurnitureByDragStart = (evt) => {
    const point = getPoint(evt);
    setIsDraggingFurniture(true);
    setDraftFurniture({ start: point, end: point });
  };

  const addFurnitureByDragMove = (evt) => {
    if (!isDraggingFurniture) return;
    const point = getPoint(evt);
    setDraftFurniture((prev) => (prev ? { ...prev, end: point } : null));
  };

  const addFurnitureByDragEnd = () => {
    if (!isDraggingFurniture || !draftFurniture) {
      setIsDraggingFurniture(false);
      return;
    }

    const rect = getRectFromDraft(draftFurniture);
    const typeName = furnitureTypeInput.trim();

    if (rect && rect.width >= gridSize && rect.height >= gridSize && typeName) {
      nextIdRef.current += 1;
      setPlacedFurniture((prev) => [
        ...prev,
        {
          id: nextIdRef.current,
          type: typeName.toLowerCase(),
          name: typeName,
          width: rect.width,
          height: rect.height,
          x: rect.x,
          y: rect.y,
          color: furnitureColorInput,
        },
      ]);
    }

    setDraftFurniture(null);
    setIsDraggingFurniture(false);
  };

  const currentDraftFurnitureRect = getRectFromDraft(draftFurniture);

  const startFurnitureMove = (evt, item) => {
    evt.stopPropagation();
    setSelectedFurnitureId(item.id);
    setFurnitureInteraction({
      mode: 'move',
      id: item.id,
      startPointer: getPoint(evt),
      startItem: { ...item },
    });
  };

  const startFurnitureResize = (evt, item, handle) => {
    evt.stopPropagation();
    setSelectedFurnitureId(item.id);
    setFurnitureInteraction({
      mode: 'resize',
      handle,
      id: item.id,
      startPointer: getPoint(evt),
      startItem: { ...item },
    });
  };

  const handleFurnitureCanvasMouseMove = (evt) => {
    if (furnitureInteraction) {
      const pointer = getPoint(evt);
      const dx = pointer.x - furnitureInteraction.startPointer.x;
      const dy = pointer.y - furnitureInteraction.startPointer.y;
      const base = furnitureInteraction.startItem;

      setPlacedFurniture((prev) =>
        prev.map((item) => {
          if (item.id !== furnitureInteraction.id) return item;

          if (furnitureInteraction.mode === 'move') {
            const x = snap(Math.max(0, Math.min(room.width - base.width, base.x + dx)));
            const y = snap(Math.max(0, Math.min(room.height - base.height, base.y + dy)));
            return { ...item, x, y };
          }

          const left = base.x;
          const top = base.y;
          const right = base.x + base.width;
          const bottom = base.y + base.height;
          let newLeft = left;
          let newTop = top;
          let newRight = right;
          let newBottom = bottom;

          if (furnitureInteraction.handle.includes('w')) {
            newLeft = Math.max(0, Math.min(right - gridSize, left + dx));
          }
          if (furnitureInteraction.handle.includes('e')) {
            newRight = Math.min(room.width, Math.max(left + gridSize, right + dx));
          }
          if (furnitureInteraction.handle.includes('n')) {
            newTop = Math.max(0, Math.min(bottom - gridSize, top + dy));
          }
          if (furnitureInteraction.handle.includes('s')) {
            newBottom = Math.min(room.height, Math.max(top + gridSize, bottom + dy));
          }

          newLeft = snap(newLeft);
          newTop = snap(newTop);
          newRight = snap(newRight);
          newBottom = snap(newBottom);

          const width = Math.max(gridSize, newRight - newLeft);
          const height = Math.max(gridSize, newBottom - newTop);

          return {
            ...item,
            x: Math.max(0, Math.min(room.width - width, newLeft)),
            y: Math.max(0, Math.min(room.height - height, newTop)),
            width,
            height,
          };
        }),
      );
      return;
    }

    if (isDraggingFurniture) {
      addFurnitureByDragMove(evt);
    }
  };

  const handleFurnitureCanvasMouseUp = () => {
    if (furnitureInteraction) {
      setFurnitureInteraction(null);
      return;
    }
    addFurnitureByDragEnd();
  };

  const layoutGridAcrossRooms = (items, roomList, margin) => {
    if (roomList.length === 0) return items;
    const sorted = [...items].sort((a, b) => b.width * b.height - a.width * a.height);
    const packers = {};
    roomList.forEach((r) => {
      packers[r.id] = { cursorX: r.x + margin, cursorY: r.y + margin, rowMaxHeight: 0 };
    });

    return sorted.map((item, index) => {
      const r = roomList[index % roomList.length];
      const p = packers[r.id];
      if (p.cursorX + item.width > r.x + r.width - margin) {
        p.cursorX = r.x + margin;
        p.cursorY += p.rowMaxHeight + margin;
        p.rowMaxHeight = 0;
      }
      const x = snap(Math.min(p.cursorX, r.x + r.width - item.width));
      const y = snap(Math.min(p.cursorY, r.y + r.height - item.height));
      p.cursorX += item.width + margin;
      p.rowMaxHeight = Math.max(p.rowMaxHeight, item.height);
      return { ...item, x, y };
    });
  };

  const runAutoPlacement = () => {
    if (rooms.length === 0 || placedFurniture.length === 0) return;
    const sortedRooms = [...rooms].sort((a, b) => b.width * b.height - a.width * a.height);
    const margin = 20;
    setPlacedFurniture(layoutGridAcrossRooms(placedFurniture, sortedRooms, margin));
  };

  const clearFurniture = () => {
    setPlacedFurniture([]);
    setDraftFurniture(null);
    setIsDraggingFurniture(false);
    setSelectedFurnitureId(null);
    setFurnitureInteraction(null);
    setAiRecommendations([]);
    setPreviewAiId(null);
  };

  const layoutBottomBandAcrossRooms = (items, roomList, margin) => {
    if (roomList.length === 0) return items;
    const sorted = [...items].sort((a, b) => b.width * b.height - a.width * a.height);
    const packers = {};
    roomList.forEach((r) => {
      const bandTop = r.y + Math.max(margin * 2, r.height * 0.26);
      packers[r.id] = { cursorX: r.x + margin, cursorY: bandTop, rowMaxHeight: 0 };
    });

    return sorted.map((item, index) => {
      const r = roomList[index % roomList.length];
      const p = packers[r.id];
      if (p.cursorX + item.width > r.x + r.width - margin) {
        p.cursorX = r.x + margin;
        p.cursorY += p.rowMaxHeight + margin;
        p.rowMaxHeight = 0;
      }
      const x = snap(Math.min(p.cursorX, r.x + r.width - item.width));
      const y = snap(Math.min(p.cursorY, r.y + r.height - item.height - margin));
      p.cursorX += item.width + margin;
      p.rowMaxHeight = Math.max(p.rowMaxHeight, item.height);
      return { ...item, x, y };
    });
  };

  const generateAiRecommendations = () => {
    if (rooms.length === 0 || placedFurniture.length === 0) {
      setAiRecommendations([]);
      setPreviewAiId(null);
      return;
    }

    const sortedRooms = [...rooms].sort((a, b) => b.width * b.height - a.width * a.height);
    const margin = 20;
    const sorted = [...placedFurniture].sort((a, b) => b.width * b.height - a.width * a.height);
    const numRooms = sortedRooms.length;
    const itemsPerRoomCeil = Math.max(1, Math.ceil(sorted.length / numRooms));

    const wallFocused = sorted.map((item, index) => {
      const r = sortedRooms[index % numRooms];
      const side = index % 4;
      let x = r.x + margin;
      let y = r.y + margin;
      const spanW = Math.max(gridSize, r.width - item.width - margin * 2);
      const spanH = Math.max(gridSize, r.height - item.height - margin * 2);

      if (side === 0) {
        x = r.x + margin + ((index * gridSize) % spanW);
        y = r.y + margin;
      } else if (side === 1) {
        x = r.x + r.width - item.width - margin;
        y = r.y + margin + ((index * gridSize) % spanH);
      } else if (side === 2) {
        x = r.x + margin + ((index * gridSize) % spanW);
        y = r.y + r.height - item.height - margin;
      } else {
        x = r.x + margin;
        y = r.y + margin + ((index * gridSize) % spanH);
      }

      return {
        ...item,
        x: snap(Math.max(r.x, Math.min(r.x + r.width - item.width, x))),
        y: snap(Math.max(r.y, Math.min(r.y + r.height - item.height, y))),
      };
    });

    const gridBalanced = layoutGridAcrossRooms(placedFurniture, sortedRooms, margin);

    const radial = sorted.map((item, index) => {
      const r = sortedRooms[index % numRooms];
      const localIndex = Math.floor(index / numRooms);
      const angle = (Math.PI * 2 * localIndex) / itemsPerRoomCeil;
      const radius = Math.min(r.width, r.height) * 0.28;
      const centerX = r.x + r.width / 2;
      const centerY = r.y + r.height / 2;
      const x = centerX + Math.cos(angle) * radius - item.width / 2;
      const y = centerY + Math.sin(angle) * radius - item.height / 2;
      return {
        ...item,
        x: snap(Math.max(r.x, Math.min(r.x + r.width - item.width, x))),
        y: snap(Math.max(r.y, Math.min(r.y + r.height - item.height, y))),
      };
    });

    const bottomBand = layoutBottomBandAcrossRooms(placedFurniture, sortedRooms, margin);

    const rawCandidates = [
      { id: 'wall-focused', name: '벽면 배치 (동선·수납)', items: wallFocused },
      { id: 'grid-balanced', name: '방별 균형 그리드', items: gridBalanced },
      { id: 'radial-flow', name: '방별 중심 배치', items: radial },
      { id: 'bottom-band', name: '하부 밀도 (채광 상부 확보)', items: bottomBand },
    ];

    const scored = rawCandidates.map((c) => {
      const m = scoreLayoutMetrics(c.items, sortedRooms);
      return {
        ...c,
        circulation: m.circulation,
        daylight: m.daylight,
        storage: m.storage,
        utilization: m.utilization,
        score: m.total,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, 3);
    setAiRecommendations(top);
    setPreviewAiId(top[0]?.id ?? null);
  };

  const applyAiRecommendation = (layoutId) => {
    const layout = aiRecommendations.find((item) => item.id === layoutId);
    if (!layout) return;
    setPlacedFurniture(layout.items.map((item) => ({ ...item })));
    setPreviewAiId(layoutId);
  };

  const previewItems =
    aiRecommendations.find((item) => item.id === previewAiId)?.items || [];

  return (
    <div className="p-6 bg-white min-h-screen">
      <h1 className="text-2xl font-bold mb-4">인테리어 플래너 도면 편집기</h1>
      <div className="flex gap-2 mb-4">
        <button
          onClick={() => setActiveTab('editor')}
          className={`px-4 py-2 rounded-md text-sm font-semibold ${activeTab === 'editor' ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-700'}`}
        >
          도면 편집
        </button>
        <button
          onClick={() => setActiveTab('next')}
          disabled={!isPlanCompleted}
          className={`px-4 py-2 rounded-md text-sm font-semibold ${
            activeTab === 'next' ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-700'
          } ${!isPlanCompleted ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          다음 작업
        </button>
      </div>

      {activeTab === 'next' ? (
        <div className="space-y-4">
          <div className="bg-white rounded-lg border border-gray-200 p-5 shadow-sm">
            <h2 className="text-xl font-bold mb-1">가구 배치 및 자동 추천</h2>
            <p className="text-sm text-gray-600">
              도면 위에서 드래그하면 입력한 종류의 가구가 생성됩니다. 자동 배치와 AI 추천은 방마다 나누어 배치하며, 모든 가구를 한 방에만 넣지 않습니다.
            </p>
          </div>

          <div className="flex flex-col xl:flex-row gap-5">
            <div className="bg-white rounded-lg border border-gray-200 shadow-sm p-3">
              <svg
                width={room.width}
                height={room.height}
                className="bg-white border-2 border-gray-800 cursor-crosshair"
                onMouseDown={addFurnitureByDragStart}
                onMouseMove={handleFurnitureCanvasMouseMove}
                onMouseUp={handleFurnitureCanvasMouseUp}
                onMouseLeave={handleFurnitureCanvasMouseUp}
              >
                <defs>
                  <pattern id="placementGrid" width={gridSize} height={gridSize} patternUnits="userSpaceOnUse">
                    <path d={`M ${gridSize} 0 L 0 0 0 ${gridSize}`} fill="none" stroke="#efefef" strokeWidth="1" />
                  </pattern>
                </defs>
                <rect width={room.width} height={room.height} fill="url(#placementGrid)" />

                {rooms.map((r) => (
                  <rect key={r.id} x={r.x} y={r.y} width={r.width} height={r.height} fill="#dbeafe55" stroke="#60a5fa" strokeWidth="2" />
                ))}

                {walls.map((wall) => (
                  <line
                    key={wall.id}
                    x1={wall.start.x}
                    y1={wall.start.y}
                    x2={wall.end.x}
                    y2={wall.end.y}
                    stroke="#111827"
                    strokeWidth="6"
                    strokeLinecap="round"
                  />
                ))}

                {windows.map((w) => (
                  <WindowDoubleLines key={w.id} w={w} />
                ))}

                {placedFurniture.map((item) => (
                  <g key={item.id}>
                    <rect
                      x={item.x}
                      y={item.y}
                      width={item.width}
                      height={item.height}
                      fill={item.color}
                      stroke="#334155"
                      strokeWidth={selectedFurnitureId === item.id ? '3' : '2'}
                      rx="6"
                      onMouseDown={(evt) => startFurnitureMove(evt, item)}
                    />
                    <text x={item.x + 8} y={item.y + 18} fontSize="12" fill="#0f172a">
                      {item.name}
                    </text>
                    {selectedFurnitureId === item.id && (
                      <>
                        <circle cx={item.x} cy={item.y} r="6" fill="#0f172a" onMouseDown={(evt) => startFurnitureResize(evt, item, 'nw')} />
                        <circle cx={item.x + item.width} cy={item.y} r="6" fill="#0f172a" onMouseDown={(evt) => startFurnitureResize(evt, item, 'ne')} />
                        <circle cx={item.x} cy={item.y + item.height} r="6" fill="#0f172a" onMouseDown={(evt) => startFurnitureResize(evt, item, 'sw')} />
                        <circle cx={item.x + item.width} cy={item.y + item.height} r="6" fill="#0f172a" onMouseDown={(evt) => startFurnitureResize(evt, item, 'se')} />
                      </>
                    )}
                  </g>
                ))}

                {previewItems.map((item) => (
                  <rect
                    key={`preview-${item.id}`}
                    x={item.x}
                    y={item.y}
                    width={item.width}
                    height={item.height}
                    fill="none"
                    stroke="#7c3aed"
                    strokeWidth="2"
                    strokeDasharray="4 4"
                  />
                ))}

                {currentDraftFurnitureRect &&
                  currentDraftFurnitureRect.width > 0 &&
                  currentDraftFurnitureRect.height > 0 && (
                    <rect
                      x={currentDraftFurnitureRect.x}
                      y={currentDraftFurnitureRect.y}
                      width={currentDraftFurnitureRect.width}
                      height={currentDraftFurnitureRect.height}
                      fill={`${furnitureColorInput}66`}
                      stroke="#334155"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                    />
                  )}
              </svg>
            </div>

            <div className="w-full xl:w-96 space-y-4">
              <div className="bg-white rounded-lg border border-gray-200 p-4">
                <h3 className="font-semibold mb-3">가구 추가</h3>
                <div className="space-y-3">
                  <div>
                    <label htmlFor="furniture-type" className="block text-sm text-gray-700 mb-1">
                      가구 종류 이름
                    </label>
                    <input
                      id="furniture-type"
                      value={furnitureTypeInput}
                      onChange={(evt) => setFurnitureTypeInput(evt.target.value)}
                      className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
                      placeholder="예: 침대, 테이블, 수납장"
                    />
                  </div>
                  <div>
                    <label htmlFor="furniture-color" className="block text-sm text-gray-700 mb-1">
                      가구 색상
                    </label>
                    <input
                      id="furniture-color"
                      type="color"
                      value={furnitureColorInput}
                      onChange={(evt) => setFurnitureColorInput(evt.target.value)}
                      className="w-full h-10 border border-gray-300 rounded px-1 py-1"
                    />
                  </div>
                </div>
                <p className="text-xs text-gray-500 mt-3">
                  캔버스에서 드래그하면 선택한 종류의 가구가 그 크기로 생성됩니다.
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  생성된 가구는 드래그 이동, 모서리 핸들로 크기 조절이 가능합니다.
                </p>
              </div>

              <div className="bg-white rounded-lg border border-gray-200 p-4">
                <h3 className="font-semibold mb-3">자동 추천</h3>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <button onClick={runAutoPlacement} className="py-2 rounded bg-emerald-100 text-emerald-900 font-semibold">
                    자동 배치 실행
                  </button>
                  <button onClick={clearFurniture} className="py-2 rounded bg-rose-100 text-rose-900 font-semibold">
                    가구 초기화
                  </button>
                </div>
                <button onClick={generateAiRecommendations} className="w-full py-2 rounded bg-violet-100 text-violet-900 font-semibold mb-2">
                  AI 추천 배치 생성
                </button>
                <p className="text-xs text-gray-500 mb-3">
                  후보는 동선·채광·수납·공간 활용 네 기준으로 점수화한 뒤, 종합 점수 상위 3안을 제시합니다. (채광은 방 상단을 창이 있는 면으로 가정합니다.)
                </p>
                <div className="space-y-2">
                  {aiRecommendations.length === 0 ? (
                    <p className="text-xs text-gray-500">AI 추천 배치를 생성하면 후보안이 표시됩니다.</p>
                  ) : (
                    aiRecommendations.map((layout) => (
                      <div key={layout.id} className="border border-gray-200 rounded p-2">
                        <div className="flex items-center justify-between text-sm mb-1">
                          <span className="font-semibold">{layout.name}</span>
                          <span className="text-violet-700 font-semibold">종합 {layout.score}</span>
                        </div>
                        <div className="text-[11px] text-gray-600 mb-2 leading-relaxed">
                          동선 {layout.circulation} · 채광 {layout.daylight} · 수납 {layout.storage} · 공간 활용 {layout.utilization}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            onClick={() => setPreviewAiId(layout.id)}
                            className={`py-1 rounded text-sm ${previewAiId === layout.id ? 'bg-violet-600 text-white' : 'bg-gray-100 text-gray-700'}`}
                          >
                            미리보기
                          </button>
                          <button
                            onClick={() => applyAiRecommendation(layout.id)}
                            className="py-1 rounded text-sm bg-indigo-600 text-white"
                          >
                            적용
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-white rounded-lg border border-gray-200 p-4">
                <h3 className="font-semibold mb-3">현재 배치</h3>
                <p className="text-sm text-gray-700 mb-2">배치된 가구: {placedFurniture.length}개</p>
                <div className="max-h-56 overflow-auto space-y-2">
                  {placedFurniture.length === 0 ? (
                    <p className="text-xs text-gray-500">아직 배치된 가구가 없습니다.</p>
                  ) : (
                    placedFurniture.map((item) => (
                      <div key={item.id} className="flex items-center justify-between text-sm bg-gray-50 rounded px-2 py-1">
                        <span>{item.name} ({item.x}, {item.y})</span>
                        <button
                          onClick={() => setPlacedFurniture((prev) => prev.filter((f) => f.id !== item.id))}
                          className="text-rose-600 font-semibold"
                        >
                          삭제
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <button
                onClick={() => setActiveTab('editor')}
                className="w-full px-4 py-2 rounded-md bg-indigo-600 text-white font-semibold"
              >
                도면 편집으로 돌아가기
              </button>

              <div className="bg-white rounded-lg border border-gray-200 p-4 text-sm text-gray-600">
                <p>벽 개수: {stats.wallCount}</p>
                <p>창문 개수: {stats.windowCount}</p>
                <p>방 개수: {stats.roomCount}</p>
                <p>총 방 면적: {stats.totalArea.toFixed(2)}m²</p>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>

      <div className="flex flex-col lg:flex-row gap-6">
        <div className="bg-white rounded-lg border border-gray-200 shadow-sm p-3">
          <svg
            width={room.width}
            height={room.height}
            className="bg-white border-2 border-gray-800 cursor-crosshair"
            onClick={handleCanvasClick}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
          >
            <defs>
              <pattern id="smallGrid" width={gridSize} height={gridSize} patternUnits="userSpaceOnUse">
                <path d={`M ${gridSize} 0 L 0 0 0 ${gridSize}`} fill="none" stroke="#ececec" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width={room.width} height={room.height} fill="url(#smallGrid)" />

            {rooms.map((r) => (
              <g key={r.id}>
                <rect x={r.x} y={r.y} width={r.width} height={r.height} fill="#bfdbfe66" stroke="#2563eb" strokeWidth="2" />
                <text x={r.x + 8} y={r.y + 18} fontSize="12" fill="#1e3a8a">
                  {Math.round((r.width * r.height) / 10000)}m²
                </text>
              </g>
            ))}

            {currentDraftRect && currentDraftRect.width > 0 && currentDraftRect.height > 0 && (
              <rect
                x={currentDraftRect.x}
                y={currentDraftRect.y}
                width={currentDraftRect.width}
                height={currentDraftRect.height}
                fill="#93c5fd44"
                stroke="#1d4ed8"
                strokeWidth="2"
                strokeDasharray="6 4"
              />
            )}

            {walls.map((wall) => (
              <line
                key={wall.id}
                x1={wall.start.x}
                y1={wall.start.y}
                x2={wall.end.x}
                y2={wall.end.y}
                stroke="#111827"
                strokeWidth="6"
                strokeLinecap="round"
              />
            ))}

            {windows.map((w) => (
              <WindowDoubleLines key={w.id} w={w} />
            ))}

            {tool === 'wall' && lineStart && (
              <circle cx={lineStart.x} cy={lineStart.y} r="6" fill="#dc2626" />
            )}
            {tool === 'window' && windowLineStart && (
              <circle cx={windowLineStart.x} cy={windowLineStart.y} r="6" fill="#0284c7" />
            )}
          </svg>
        </div>

        <div className="w-full lg:w-80 space-y-4">
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <h2 className="font-semibold mb-3">도구</h2>
            <div className="grid grid-cols-3 gap-2 mb-3">
              <button
                onClick={() => {
                  setTool('wall');
                  setDraftRoom(null);
                  setWindowLineStart(null);
                }}
                className={`py-2 rounded text-sm font-semibold ${tool === 'wall' ? 'bg-indigo-600 text-white' : 'bg-gray-100'}`}
              >
                벽
              </button>
              <button
                onClick={() => {
                  setTool('room');
                  setLineStart(null);
                  setWindowLineStart(null);
                }}
                className={`py-2 rounded text-sm font-semibold ${tool === 'room' ? 'bg-indigo-600 text-white' : 'bg-gray-100'}`}
              >
                방
              </button>
              <button
                onClick={() => {
                  setTool('window');
                  setLineStart(null);
                  setDraftRoom(null);
                }}
                className={`py-2 rounded text-sm font-semibold ${tool === 'window' ? 'bg-sky-600 text-white' : 'bg-gray-100'}`}
              >
                창문
              </button>
            </div>
            <div className="text-xs text-gray-600 space-y-1">
              <p>- 벽·창문: 시작점 클릭 후 끝점 클릭</p>
              <p>- 방: 드래그해서 사각형 생성</p>
              <p>- 그리드 단위: 20px (스냅 적용)</p>
            </div>
          </div>

          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <h2 className="font-semibold mb-3">편집</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button onClick={undo} className="py-2 rounded bg-amber-100 text-amber-900 font-semibold">
                실행 취소
              </button>
              <button onClick={resetAll} className="py-2 rounded bg-rose-100 text-rose-900 font-semibold">
                전체 초기화
              </button>
              <button
                onClick={openNextTab}
                disabled={!isPlanCompleted}
                className={`py-2 rounded font-semibold sm:col-span-2 ${
                  isPlanCompleted ? 'bg-emerald-100 text-emerald-900' : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                }`}
              >
                도면 완성 후 다음 작업 열기
              </button>
            </div>
            {!isPlanCompleted && (
              <p className="mt-2 text-xs text-gray-500">다음 단계로 이동하려면 벽 1개 이상, 방 1개 이상을 그려주세요.</p>
            )}
          </div>

          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <h2 className="font-semibold mb-3">도면 정보</h2>
            <div className="space-y-1 text-sm text-gray-700">
              <p>벽 개수: {stats.wallCount}</p>
              <p>창문 개수: {stats.windowCount}</p>
              <p>방 개수: {stats.roomCount}</p>
              <p>총 방 면적: {stats.totalArea.toFixed(2)}m²</p>
            </div>
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
};

export default InteriorPlanner;

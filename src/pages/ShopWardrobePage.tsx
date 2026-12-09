import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Eye, RotateCcw, ShoppingBag, Sparkles, Undo2 } from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import { SHOP_ITEMS } from '../data/shopItems';
import type { PieceSetId, ShopCategory, ShopItem, ThemeId } from '../types/models';
import { canRefundPurchase } from '../modules/economy/EconomyEngine';
import { ChessBoard2D } from '../components/board/ChessBoard2D';

const CATEGORIES: { id: 'all' | ShopCategory; label: string }[] = [
  { id: 'all', label: 'Всё' },
  { id: 'theme', label: 'Темы' },
  { id: 'pieceSet', label: 'Фигуры' },
  { id: 'boardStyle', label: 'Доски' },
  { id: 'moveEffect', label: 'Эффекты' },
  { id: 'soundPack', label: 'Звуки' },
  { id: 'frame', label: 'Рамки' },
  { id: 'title', label: 'Титулы' },
  { id: 'consumable', label: 'Расходники' },
];

export const ShopWardrobePage: React.FC = () => {
  const {
    profile,
    ownedItemIds,
    inventoryRecords,
    buyShopItem,
    refundLastPurchase,
    equipItem,
    startThemePreview,
  } = useAppStore();

  const [catFilter, setCatFilter] = useState<'all' | ShopCategory>('all');
  const [previewPieceSet, setPreviewPieceSet] = useState<PieceSetId | null>(null);
  const [confirmItem, setConfirmItem] = useState<ShopItem | null>(null);

  const transactions = useLiveQuery(
    () => (profile ? db.transactions.where('userId').equals(profile.id).reverse().limit(15).toArray() : []),
    [profile?.id]
  );

  const filtered = useMemo(
    () => SHOP_ITEMS.filter((i) => catFilter === 'all' || i.category === catFilter),
    [catFilter]
  );

  if (!profile) return null;

  const isEquipped = (item: ShopItem) => {
    if (item.category === 'theme') return profile.settings.theme === item.targetValue;
    if (item.category === 'pieceSet') return profile.settings.pieceSet === item.targetValue;
    if (item.category === 'boardStyle') return profile.settings.boardStyle === item.targetValue;
    if (item.category === 'moveEffect') return profile.settings.moveEffect === item.targetValue;
    if (item.category === 'soundPack') return profile.settings.soundPack === item.targetValue;
    if (item.category === 'frame') return profile.equippedFrameId === item.targetValue;
    if (item.category === 'title') return profile.equippedTitle === item.targetValue;
    return false;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="cq-section-head">
        <div>
          <span className="cq-badge cq-badge-accent">Никаких платежей · Всё открывается Знаниями</span>
          <h1 className="cq-title-xl" style={{ marginTop: 6 }}>Магазин и Гардероб</h1>
        </div>
        <div className="cq-card" style={{ padding: '10px 16px' }}>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Баланс Знаний</div>
          <div className="mono" style={{ fontWeight: 800, fontSize: '1.3rem', color: 'var(--accent-gold)' }}>
            ✦ {profile.coins}
          </div>
        </div>
      </div>

      {/* Live Preview Board + Category Filters */}
      <div className="cq-board-workspace">
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="cq-title-md">Живой предпросмотр</h3>
            {previewPieceSet && (
              <button type="button" className="cq-btn cq-btn-sm" onClick={() => setPreviewPieceSet(null)}>
                <RotateCcw size={13} /> Сбросить
              </button>
            )}
          </div>
          <ChessBoard2D
            fen="r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 6"
            interactive={false}
            allowDrawArrows={false}
            pieceSet={previewPieceSet ?? profile.settings.pieceSet}
            moveEffect={profile.settings.moveEffect}
          />
          <p className="cq-muted" style={{ fontSize: '0.8rem' }}>
            Любую тему интерфейса можно примерить на 30 секунд перед покупкой, а покупку вернуть в течение 10 минут.
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="cq-tabs">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`cq-tab ${catFilter === c.id ? 'active' : ''}`}
                onClick={() => setCatFilter(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="cq-grid-2" style={{ gap: 12 }}>
            {filtered.map((item) => {
              const owned = item.category !== 'consumable' && ownedItemIds.has(item.id);
              const equipped = isEquipped(item);
              const invRec = inventoryRecords.find((r) => r.itemId === item.id);
              const refundable = invRec && invRec.spentCoins > 0 && canRefundPurchase(invRec.acquiredAt);

              return (
                <div
                  key={item.id}
                  className="cq-card"
                  style={{
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 10,
                    borderColor: equipped ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span
                        className={`cq-badge ${
                          item.rarity === 'legendary'
                            ? 'cq-badge-gold'
                            : item.rarity === 'epic'
                              ? 'cq-badge-accent'
                              : ''
                        }`}
                      >
                        {item.rarity}
                      </span>
                      {item.price > 0 && !owned && (
                        <span className="mono" style={{ fontWeight: 800, color: 'var(--accent-gold)' }}>
                          ✦ {item.price}
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 800, fontSize: '0.94rem', marginTop: 6 }}>{item.name}</div>
                    <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 3 }}>
                      {item.description}
                    </p>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {item.category === 'theme' && !owned && (
                      <button
                        type="button"
                        className="cq-btn cq-btn-sm"
                        onClick={() => startThemePreview(item.targetValue as ThemeId)}
                      >
                        <Eye size={13} /> Примерка 30с
                      </button>
                    )}
                    {item.category === 'pieceSet' && (
                      <button
                        type="button"
                        className="cq-btn cq-btn-sm"
                        onClick={() => setPreviewPieceSet(item.targetValue as PieceSetId)}
                      >
                        <Sparkles size={13} /> На доске
                      </button>
                    )}

                    {owned ? (
                      <>
                        <button
                          type="button"
                          className={`cq-btn cq-btn-sm ${equipped ? '' : 'cq-btn-primary'}`}
                          disabled={equipped}
                          onClick={() => equipItem(item.id)}
                        >
                          {equipped ? <><Check size={13} /> Надето</> : 'Надеть'}
                        </button>
                        {refundable && (
                          <button type="button" className="cq-btn cq-btn-sm" onClick={() => refundLastPurchase(item.id)}>
                            <Undo2 size={13} /> Возврат
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        className="cq-btn cq-btn-sm cq-btn-gold"
                        disabled={profile.coins < item.price}
                        onClick={() => setConfirmItem(item)}
                      >
                        <ShoppingBag size={13} /> Купить за {item.price}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Transaction Ledger */}
      <div className="cq-card">
        <h3 className="cq-title-md" style={{ marginBottom: 10 }}>Журнал монет «Знания»</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(transactions ?? []).map((tx) => (
            <div
              key={tx.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '0.84rem',
                padding: '6px 10px',
                background: 'var(--bg-surface-2)',
                borderRadius: 8,
              }}
            >
              <span>{tx.reason}</span>
              <span
                className="mono"
                style={{
                  fontWeight: 800,
                  color: tx.type === 'spend' ? 'var(--accent-danger)' : 'var(--accent-emerald)',
                }}
              >
                {tx.type === 'spend' ? `-${tx.amount}` : `+${tx.amount}`} ✦
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Purchase Confirmation Modal */}
      {confirmItem && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(4,8,15,0.75)',
            zIndex: 85,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setConfirmItem(null)}
        >
          <div className="cq-card-elevated" style={{ width: 'min(420px, 100%)', display: 'flex', flexDirection: 'column', gap: 12 }} onClick={(e) => e.stopPropagation()}>
            <h3 className="cq-title-md">Подтвердить покупку?</h3>
            <p className="cq-muted">
              Предмет <strong>{confirmItem.name}</strong> стоит <strong className="mono">{confirmItem.price} Знаний</strong>.
              (Ты сможешь вернуть монеты в течение 10 минут).
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="cq-btn" onClick={() => setConfirmItem(null)}>Отмена</button>
              <button
                type="button"
                className="cq-btn cq-btn-gold"
                onClick={async () => {
                  await buyShopItem(confirmItem.id);
                  setConfirmItem(null);
                }}
              >
                Купить и надеть
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

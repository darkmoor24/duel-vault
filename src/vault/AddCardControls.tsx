import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DuplicateCardError,
  addNewCardToDeck,
  addPhysicalCopies,
  getCardPhysicalSummary,
  getDeckDetails,
  setDeckSlot,
  upsertCard,
} from '../core/db';
import { normalizeText } from '../core/normalize';
import {
  BINDER_LOCATION,
  type CardRecord,
  type CardZone,
  type DefaultCardZone,
} from '../core/types';
import { CardScannerModal } from '../scanner/CardScannerModal';
import { CameraIcon, PlusIcon } from '../shell/Icons';
import { canvasToJpegBlob, downscaleImageFile } from '../shell/imageUtils';
import { CollectionCardModal } from './CollectionCardModal';
import { errorMessage } from './vaultShared';

export interface AddCardDeckContext {
  deckId: string;
  deckName: string;
  zone: CardZone;
}

/**
 * ¿El nombre tecleado es esa carta (su nombre o uno de sus alias)? Si la
 * colisión vino de un alias tecleado que pertenece a otra carta, vincular
 * esa otra sería silencioso y equivocado: se devuelve el alias en
 * conflicto para avisar con un error claro y no tocar nada.
 */
function aliasCollision(
  typedName: string,
  typedAliases: string[],
  existing: CardRecord,
): string | null {
  const existingTerms = new Set([existing.normalizedName, ...existing.normalizedAliases]);
  if (existingTerms.has(normalizeText(typedName))) return null;
  return typedAliases.find((a) => existingTerms.has(normalizeText(a))) ?? typedName;
}

/** Aviso de datos tecleados que no se aplicaron sobre el registro existente. */
function discardedNotice(
  typedAliases: string[],
  existing: CardRecord,
  hasPhoto: boolean,
): string {
  const existingTerms = new Set([existing.normalizedName, ...existing.normalizedAliases]);
  const newAliases = typedAliases.filter((a) => !existingTerms.has(normalizeText(a)));
  const parts: string[] = [];
  if (hasPhoto) parts.push('la foto');
  if (newAliases.length > 0) {
    parts.push(`el alias nuevo (${newAliases.join(', ')})`);
  }
  if (parts.length === 0) return '';
  return ` No se aplicó ${parts.join(' ni ')} porque la carta ya tenía registro; edítala desde Colección si quieres cambiarlo.`;
}

/**
 * Control único para agregar cartas (ítem 13): [Escanear] [Manual], en ese
 * orden y con el mismo estilo en Colección y en Mazos.
 *
 * - Sin `deckContext`: el manual no muestra sección y la cantidad es de
 *   colección (0-3 o Personalizado); guarda en la colección.
 * - Con `deckContext`: el manual muestra la sección del mazo (Main/Extra/
 *   Side, inicial la del contexto), cantidad 1-3 y si ya se tiene
 *   físicamente; la carta se crea en la colección y entra al mazo. Si ya
 *   existía, se vincula la existente sin reducir el slot (queda el máximo
 *   entre lo que ya había en la zona y lo pedido) y se avisa qué se hizo;
 *   las copias físicas siguen el checkbox (sin marcar: ninguna; marcado:
 *   se jalan de la colección y se registran las que falten).
 * - Sin `deckContext`, si la carta ya existía se suman las copias pedidas
 *   a la existente y se avisa (cantidad 0: solo el aviso).
 */
export function AddCardControls({
  deckContext,
  onSaved,
  className,
}: {
  deckContext?: { deckId: string; deckName: string; zone: CardZone };
  onSaved: () => void;
  className?: string;
}) {
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  // Estado de la creación manual.
  const [nameInput, setNameInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');
  const [quantity, setQuantity] = useState<number | null>(1);
  const [targetZone, setTargetZone] = useState<CardZone>(deckContext?.zone ?? 'MAIN');
  const [ownedPhysically, setOwnedPhysically] = useState(true);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // Aviso visible tras vincular/sumar sobre una carta que ya existía.
  const [notice, setNotice] = useState('');
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    previewUrlRef.current = photoPreviewUrl;
  }, [photoPreviewUrl]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  const clearPhoto = () => {
    setPhotoBlob(null);
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPhotoPreviewUrl(null);
  };

  const openManual = () => {
    setNameInput('');
    setAliasInput('');
    setQuantity(1);
    setTargetZone(deckContext?.zone ?? 'MAIN');
    setOwnedPhysically(true);
    clearPhoto();
    setFormError('');
    setManualOpen(true);
  };

  const closeManual = () => {
    setManualOpen(false);
    clearPhoto();
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (!file) return;
    setFormError('');
    try {
      const img = await downscaleImageFile(file, 420);
      const canvas = document.createElement('canvas');
      img.drawRegion(canvas, 0, 0, img.width, img.height, 420);
      img.release();
      const jpeg = await canvasToJpegBlob(canvas, 0.75);
      clearPhoto();
      const url = URL.createObjectURL(jpeg);
      previewUrlRef.current = url;
      setPhotoBlob(jpeg);
      setPhotoPreviewUrl(url);
    } catch (err) {
      setFormError(errorMessage(err, 'Error procesando foto.'));
    }
  };

  const handleSaveManual = async () => {
    if (quantity === null) return;
    setSaving(true);
    setFormError('');
    setNotice('');
    try {
      const aliases = aliasInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      // Duplicado cuyo nombre tecleado sí es esa carta: devuelve la
      // existente. Si la colisión fue un alias de otra carta, error claro
      // y no se vincula ni se suma nada.
      const existingOrThrow = (err: unknown): CardRecord => {
        if (!(err instanceof DuplicateCardError)) throw err;
        const conflict = aliasCollision(nameInput, aliases, err.existingCard);
        if (conflict !== null) {
          throw new Error(
            `El alias "${conflict}" ya pertenece a "${err.existingCard.name}", que es otra carta. No se vinculó nada: cambia o quita ese alias.`,
          );
        }
        return err.existingCard;
      };

      if (!deckContext) {
        try {
          await upsertCard({
            name: nameInput,
            aliases,
            defaultZone: 'MAIN',
            mediaBlob: photoBlob ?? undefined,
            addPhysicalCopies: quantity,
            copyLocationDeckId: BINDER_LOCATION,
          });
        } catch (err) {
          // Ya existía: se suman las copias pedidas a la existente (0 =
          // solo avisar), sin error seco ni registro duplicado.
          const existing = existingOrThrow(err);
          if (quantity > 0) {
            await addPhysicalCopies(existing.id, quantity, BINDER_LOCATION);
          }
          setNotice(
            `Ya existía en tu colección como "${existing.name}".` +
              (quantity > 0
                ? ` Se sumaron ${quantity} copia(s) física(s) a tu colección.`
                : ' No se agregó ninguna copia (cantidad 0).') +
              discardedNotice(aliases, existing, photoBlob !== null),
          );
        }
      } else {
        const defaultZone: DefaultCardZone = targetZone === 'SIDE' ? 'MAIN' : targetZone;
        try {
          await addNewCardToDeck({
            deckId: deckContext.deckId,
            zone: targetZone,
            quantity,
            name: nameInput,
            aliases,
            defaultZone,
            mediaBlob: photoBlob ?? undefined,
            physicalCopies: ownedPhysically ? quantity : 0,
          });
        } catch (err) {
          // Ya existía: se vincula sin reducir el slot de la zona (queda
          // el máximo entre lo que ya había y lo pedido) y las copias
          // físicas siguen el checkbox "Ya la tengo físicamente".
          const existing = existingOrThrow(err);
          const [details, summary] = await Promise.all([
            getDeckDetails(deckContext.deckId),
            getCardPhysicalSummary(existing.id),
          ]);
          const currentInZone =
            details.slots.find((s) => s.cardId === existing.id && s.zone === targetZone)
              ?.quantity ?? 0;
          const otherZones = details.slots
            .filter((s) => s.cardId === existing.id && s.zone !== targetZone)
            .reduce((sum, s) => sum + s.quantity, 0);
          const finalQty = Math.max(currentInZone, quantity);
          const presentInDeck =
            summary.inDecks.find((d) => d.deckId === deckContext.deckId)?.count ?? 0;
          const missingPhysical = Math.max(0, otherZones + finalQty - presentInDeck);

          let physicalNote = ' Sin copias físicas nuevas (no marcaste que ya la tienes).';
          if (!ownedPhysically || missingPhysical === 0) {
            await setDeckSlot(deckContext.deckId, existing.id, targetZone, finalQty, {
              type: 'none',
            });
            if (ownedPhysically) {
              physicalNote = ' Las copias físicas ya estaban en este mazo.';
            }
          } else if (summary.inBinder >= missingPhysical) {
            await setDeckSlot(deckContext.deckId, existing.id, targetZone, finalQty, {
              type: 'pull-from-binder',
              count: missingPhysical,
            });
            physicalNote = ` Se trajeron ${missingPhysical} copia(s) física(s) desde tu colección.`;
          } else if (summary.inBinder === 0) {
            await setDeckSlot(deckContext.deckId, existing.id, targetZone, finalQty, {
              type: 'add-new-copies',
              count: missingPhysical,
            });
            physicalNote = ` Se registraron ${missingPhysical} copia(s) física(s) nueva(s) en este mazo.`;
          } else {
            // Hay algunas en la colección pero no alcanzan: se jalan esas
            // y se registran solo las faltantes (sin crear de más).
            await setDeckSlot(deckContext.deckId, existing.id, targetZone, finalQty, {
              type: 'pull-from-binder',
              count: summary.inBinder,
            });
            const created = missingPhysical - summary.inBinder;
            await addPhysicalCopies(existing.id, created, deckContext.deckId);
            physicalNote =
              ` Se trajeron ${summary.inBinder} copia(s) desde tu colección y se registraron ${created} nueva(s) en este mazo.`;
          }

          setNotice(
            `Ya existía en tu colección como "${existing.name}". Quedó en ${finalQty} copia(s) en la sección elegida de ${deckContext.deckName}` +
              (currentInZone > quantity
                ? ` (ya había ${currentInZone}; no se redujo).`
                : '.') +
              physicalNote +
              discardedNotice(aliases, existing, photoBlob !== null),
          );
        }
      }
      closeManual();
      onSaved();
    } catch (err) {
      setFormError(errorMessage(err, 'Error guardando carta.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className={`flex items-center gap-1.5 ${className ?? ''}`}>
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="min-h-10 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5"
        >
          <CameraIcon className="w-3.5 h-3.5" />
          <span>Escanear</span>
        </button>
        <button
          type="button"
          onClick={openManual}
          className="min-h-10 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-cyan-500/30 hover:border-cyan-300/60 text-cyan-100 text-xs font-semibold flex items-center gap-1"
        >
          <PlusIcon className="w-3.5 h-3.5" />
          <span>Manual</span>
        </button>
      </div>

      {/* Portal a body: en Colección este control vive en la barra superior,
          cuyo backdrop-filter crea un bloque contenedor para descendientes
          fixed; sin portal, el fondo del modal solo cubriría la barra y el
          resto se vería transparente. */}
      {createPortal(
        <>
      {notice && (
        <div
          role="status"
          className="fixed left-3 right-3 sm:left-auto sm:max-w-md bottom-[max(1rem,env(safe-area-inset-bottom))] z-[60] flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-zinc-900 p-3 text-xs text-amber-100 shadow-2xl"
        >
          <p className="flex-1">{notice}</p>
          <button
            type="button"
            onClick={() => setNotice('')}
            aria-label="Cerrar aviso"
            className="min-h-10 px-2.5 rounded-lg bg-zinc-800 text-zinc-200 font-semibold shrink-0"
          >
            OK
          </button>
        </div>
      )}

      <CardScannerModal
        open={scannerOpen}
        deckContext={deckContext}
        onClose={() => setScannerOpen(false)}
        onSaved={onSaved}
      />

      {manualOpen && (
        <CollectionCardModal
          editingId={null}
          photoPreviewUrl={photoPreviewUrl}
          thumbTick={0}
          nameInput={nameInput}
          setNameInput={setNameInput}
          aliasInput={aliasInput}
          setAliasInput={setAliasInput}
          defaultZone={targetZone === 'EXTRA' ? 'EXTRA' : 'MAIN'}
          setDefaultZone={() => undefined}
          initialCopies={quantity}
          setInitialCopies={setQuantity}
          deckContext={
            deckContext
              ? {
                  deckName: deckContext.deckName,
                  targetZone,
                  onTargetZoneChange: setTargetZone,
                  ownedPhysically,
                  onOwnedPhysicallyChange: setOwnedPhysically,
                }
              : undefined
          }
          detailSummary={null}
          moveFrom={BINDER_LOCATION}
          setMoveFrom={() => undefined}
          moveTo={BINDER_LOCATION}
          setMoveTo={() => undefined}
          deckOptions={[]}
          formError={formError}
          saving={saving}
          confirmDelete={false}
          setConfirmDelete={() => undefined}
          handlePhotoFile={handlePhotoFile}
          refreshEditSummary={async () => undefined}
          handleSaveForm={handleSaveManual}
          onClose={closeManual}
          onDeleted={async () => undefined}
        />
      )}
        </>,
        document.body,
      )}
    </>
  );
}

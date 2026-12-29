import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useFuelEconomy } from '../hooks/useFuelEconomy'
import CarTypeButtons from './CarTypeButtons'
import { Button, Icon, IconButton, Notice, Select, TextField } from './ui'
import { vehicleText, type CarTypeId, type Vehicle } from '../utils/carTypes'
import carArt from '../assets/location-icons/car.webp'

// Typed MPG is held to what a road vehicle can have; a slip like 2500 would show gas for cents
const MAX_TYPED_MPG = 200

interface VehicleSelectorProps {
  open: boolean
  onClose: () => void
  vehicle: Vehicle
  onPickType: (id: CarTypeId) => void
  onMpgChange: (mpg: number, label: string) => void
}

const FOCUSABLE =
  'button:not([disabled]), select:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Vehicle precision mode (FR-8) as a bottom sheet (ruled .decision-log.md:48).
// The cascading Year → Make → Model selection and its auto-resolve-on-Model
// behavior are unchanged from the inline panel — only the presentation and the
// dialog/focus contract are new. The gear trigger now lives in the Header; this
// sheet is opened/closed by App via the `open`/`onClose` props. The four kinds of car stand on top: one
// tap, no outside list (ADR-145).
export default function VehicleSelector({ open, onClose, vehicle, onPickType, onMpgChange }: VehicleSelectorProps) {
  const [year, setYear] = useState('')
  const [make, setMake] = useState('')
  const [model, setModel] = useState('')
  const [mpgProblem, setMpgProblem] = useState(false)
  // bumped on every Year/Make/Model change — an MPG lookup that finishes
  // after the selection moved on must never report its result
  const selectionRef = useRef(0)
  const dialogRef = useRef<HTMLDivElement>(null)
  const { years, makes, models, error, loadYears, loadMakes, loadModels, resolveMpg, clearError } =
    useFuelEconomy()

  // On open: drop any stale error, lazy-load the Year list, lock body scroll,
  // and move focus into the sheet. On close (cleanup): restore scroll and return
  // focus to whatever opened the sheet (the Header gear).
  useEffect(() => {
    if (!open) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    clearError()
    if (years.length === 0) void loadYears()

    const { body } = document
    const prevOverflow = body.style.overflow
    body.style.overflow = 'hidden'
    dialogRef.current?.querySelector<HTMLElement>('select, ' + FOCUSABLE)?.focus()

    return () => {
      body.style.overflow = prevOverflow
      previouslyFocused?.focus()
    }
    // run only on the open/close transition; cascade state is read fresh inside
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Every way out empties the menus. A pick left over from last time can't be picked again, which
  // looks like a stuck list (ADR-130).
  const close = () => {
    selectionRef.current += 1
    setYear('')
    setMake('')
    setModel('')
    setMpgProblem(false)
    onClose()
  }

  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== 'Tab') return
    const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE)
    if (!focusables || focusables.length === 0) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  // without the year list the three menus are empty and can't be used
  const listDown = error !== null && years.length === 0

  // the menu that held focus is gone then; keep focus inside the sheet
  useEffect(() => {
    if (open && listDown) dialogRef.current?.focus()
  }, [open, listDown])

  const handleYearChange = (nextYear: string) => {
    selectionRef.current += 1
    setYear(nextYear)
    setMake('')
    setModel('')
    if (nextYear !== '') void loadMakes(nextYear)
  }

  const handleMakeChange = (nextMake: string) => {
    selectionRef.current += 1
    setMake(nextMake)
    setModel('')
    if (nextMake !== '') void loadModels(year, nextMake)
  }

  const handleModelChange = async (nextModel: string) => {
    const selection = ++selectionRef.current
    setModel(nextModel)
    if (nextModel === '') return
    const resolved = await resolveMpg(year, make, nextModel)
    // a failed lookup keeps the sheet open with the error on display;
    // an abandoned one (selection changed while in flight) is dropped
    if (resolved !== null && selection === selectionRef.current) {
      onMpgChange(resolved, `${year} ${make} ${nextModel}`)
      close()
    }
  }

  // The way to set a car while the list doesn't answer, or has no MPG for it (ADR-130)
  const handleTypedCar = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const typed = Number(String(form.get('mpg')).trim().replace(',', '.'))
    if (!(typed >= 1 && typed <= MAX_TYPED_MPG)) {
      setMpgProblem(true)
      return
    }
    const picked = [year, make, model].every((part) => part !== '') ? `${year} ${make} ${model}` : ''
    onMpgChange(typed, String(form.get('car')).trim() || picked || 'Your car')
    close()
  }

  if (!open) return null
  const current = vehicleText(vehicle)

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onKeyDown={handleKeyDown}>
      <div
        aria-hidden="true"
        onClick={close}
        style={{ position: 'absolute', inset: 0, background: 'var(--scrim)' }}
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Vehicle settings"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          maxWidth: 640,
          maxHeight: '100%', // error, form and lists together are taller than a small phone
          overflowY: 'auto',
          margin: '0 auto',
          background: 'var(--surface-card)',
          borderTopLeftRadius: 'var(--radius-2xl)',
          borderTopRightRadius: 'var(--radius-2xl)',
          boxShadow: 'var(--shadow-lg)',
          padding: 'var(--space-5)',
          display: 'grid',
          gap: 'var(--space-4)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <img src={carArt} alt="" aria-hidden="true" width={22} height={22} className="gma-location-pin" />
            <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-semibold)', margin: 0 }}>
              Your vehicle
            </h2>
          </div>
          <IconButton aria-label="Close" size="sm" onClick={close}>
            <Icon name="x" size={18} />
          </IconButton>
        </div>
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', margin: 0 }}>
          Pick the kind of car for a typical figure, or your exact car. Without one we show the miles but no
          gas cost.
        </p>
        {current !== null && (
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-body)', margin: 0 }}>
            Currently using{' '}
            <strong style={{ fontWeight: 'var(--weight-semibold)' }}>
              {current}
            </strong>
          </p>
        )}
        <CarTypeButtons
          selected={vehicle.carType}
          onPick={(id) => {
            onPickType(id)
            close()
          }}
        />
        <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--weight-semibold)', margin: 0 }}>
          Your exact car
        </h3>
        {error !== null && (
          <Notice variant="error" role="alert" icon={<Icon name="triangle-alert" size={16} />}>
            {error}{' '}
            {current !== null
              ? 'Your saved car stays as it is.'
              : 'Pick the kind of car above, or type your MPG.'}
          </Notice>
        )}
        {error !== null && (
          <form onSubmit={handleTypedCar} style={{ display: 'grid', gap: 'var(--space-4)' }}>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-body)', margin: 0 }}>
              You can type your car&apos;s MPG.
            </p>
            <TextField label="Car (optional)" name="car" placeholder="e.g. 2015 Ford F-150" maxLength={60} />
            <TextField
              label="MPG"
              name="mpg"
              inputMode="decimal"
              placeholder="e.g. 24"
              maxLength={6}
              onChange={() => setMpgProblem(false)}
              error={mpgProblem ? `Enter a number from 1 to ${MAX_TYPED_MPG}.` : undefined}
            />
            <Button type="submit">Save my car</Button>
          </form>
        )}
        {!listDown && (
          <>
            <Select
              label="Year"
              value={year}
              placeholder="Select year"
              options={years.map((option) => ({ value: option, label: option }))}
              onChange={(event) => handleYearChange(event.target.value)}
            />
            <Select
              label="Make"
              value={make}
              placeholder="Select make"
              disabled={year === ''}
              options={makes.map((option) => ({ value: option, label: option }))}
              onChange={(event) => handleMakeChange(event.target.value)}
            />
            <Select
              label="Model"
              value={model}
              placeholder="Select model"
              disabled={make === ''}
              options={models.map((option) => ({ value: option, label: option }))}
              onChange={(event) => void handleModelChange(event.target.value)}
            />
          </>
        )}
      </div>
    </div>
  )
}

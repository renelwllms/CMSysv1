import { useState } from 'react';
import { ModalDialog } from '@/components/ModalDialog';
import { formatCurrency } from '@/lib/currency';
import { MenuCategory, type MenuItem } from '@/types';

const coldDrink = /\b(iced|cold|smoothie|frappe|frappé|shake|juice|lemonade|soda|sparkling|bubble tea)\b/i;
const espressoDrink = /\b(espresso|coffee|americano|long black|flat white|latte|cappuccino|cappucino|mocha|macchiato|piccolo|cortado|ristretto|affogato|short black)\b/i;
const milkDrink = /\b(flat white|latte|cappuccino|cappucino|mocha|macchiato|piccolo|cortado|hot chocolate|milk tea|shake|chai|matcha)\b/i;
const madeToOrder = /\b(tea|chai|matcha|chocolate)\b/i;

export function isEspressoTile(item: MenuItem) {
  return item.category === MenuCategory.DRINKS && espressoDrink.test(item.name) && !coldDrink.test(item.name);
}

function drinkGroups(item: MenuItem) {
  if (item.category !== MenuCategory.DRINKS) return [];
  const iced = coldDrink.test(item.name);
  const coffee = espressoDrink.test(item.name);
  const milk = milkDrink.test(item.name);
  const groups: { label: string; choices: string[] }[] = [];
  if (iced) groups.push({ label: 'Ice', choices: ['No ice', 'Less ice', 'Extra ice'] });
  if (iced || coffee || milk || madeToOrder.test(item.name)) {
    groups.push({ label: 'Sugar', choices: ['No sugar', 'Less sugar', 'Extra sugar'] });
  }
  if (milk) groups.push({ label: 'Milk', choices: ['Whole milk', 'Oat milk', 'Soy milk', 'Almond milk'] });
  return groups;
}

export function hasDrinkOptions(item: MenuItem) {
  return drinkGroups(item).length > 0;
}

interface ProductOptionsProps {
  item: MenuItem;
  currency: string;
  onAdd: (sizeLabel: string | undefined, notes: string) => void;
  onDismiss: () => void;
}

export function ProductOptions({ item, currency, onAdd, onDismiss }: ProductOptionsProps) {
  const sizes = item.sizes ?? [];
  const groups = drinkGroups(item);
  const [sizeIndex, setSizeIndex] = useState(item.price != null ? -1 : 0);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const size = sizes[sizeIndex];
  const price = Number(size?.price ?? item.price ?? 0);

  return (
    <ModalDialog title={item.name} className="pos-modifier-drawer" onDismiss={onDismiss}>
      <form onSubmit={event => {
        event.preventDefault();
        const notes = [...groups.map(group => choices[group.label]), note.trim()].filter(Boolean).join(' · ');
        onAdd(size?.label, notes);
      }} className="pos-modifier-form">
        {sizes.length > 0 && (
          <fieldset className="pos-option-group">
            <legend>Size</legend>
            <div className="pos-option-choices">
              {item.price != null && (
                <label className="pos-button pos-option">
                  <input type="radio" name="size" className="sr-only" checked={sizeIndex === -1} onChange={() => setSizeIndex(-1)} />
                  Base price · {formatCurrency(Number(item.price), currency)}
                </label>
              )}
              {sizes.map((option, index) => (
                <label key={option.label} className="pos-button pos-option">
                  <input type="radio" name="size" className="sr-only" checked={sizeIndex === index} onChange={() => setSizeIndex(index)} />
                  {option.label} · {formatCurrency(Number(option.price), currency)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {groups.map(group => (
          <fieldset key={group.label} className="pos-option-group">
            <legend>{group.label}</legend>
            <div className="pos-option-choices">
              {['', ...group.choices].map(choice => (
                <label key={choice} className="pos-button pos-option">
                  <input type="radio" name={group.label} className="sr-only" checked={(choices[group.label] ?? '') === choice}
                    onChange={() => setChoices(current => ({ ...current, [group.label]: choice }))} />
                  {choice || 'Default'}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <label className="pos-label">
          Item notes
          <textarea className="pos-field" rows={2} value={note} onChange={event => setNote(event.target.value)} />
        </label>
        {groups.length > 0 && <p className="pos-muted text-xs">Drink preferences go to the kitchen as notes at the menu price.</p>}
        <div className="pos-modifier-footer">
          <button type="submit" className="pos-button pos-primary w-full">
            Add to cart · {formatCurrency(price, currency)}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

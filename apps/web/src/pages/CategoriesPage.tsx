import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client.ts";

type CategoryRow = {
  id: string;
  name: string;
  color: string | null;
  isSystem: boolean;
};

const inputClass = "mt-2 w-full border border-line bg-white/70 px-3 py-2";

export function CategoriesPage() {
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { name: string; color: string }>>({});
  const [name, setName] = useState("");
  const [color, setColor] = useState("#8d5a32");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const data = await api<{ categories: CategoryRow[] }>("/api/categories");
    setCategories(data.categories);
    setDrafts(
      Object.fromEntries(
        data.categories.map((category) => [
          category.id,
          { name: category.name, color: category.color ?? "#8d5a32" },
        ]),
      ),
    );
  }

  useEffect(() => {
    let active = true;
    load().catch((caught: unknown) => {
      if (active) {
        setError(caught instanceof Error ? caught.message : "Could not load categories.");
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function createCategory(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api("/api/categories", {
        method: "POST",
        body: JSON.stringify({ name, color }),
      });
      setName("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add the category.");
    }
  }

  async function save(category: CategoryRow) {
    const draft = drafts[category.id];
    if (!draft) {
      return;
    }
    setError(null);
    try {
      await api(`/api/categories/${category.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: draft.name, color: draft.color }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the category.");
    }
  }

  async function remove(category: CategoryRow, reassignCategoryId: string) {
    if (!window.confirm(`Delete ${category.name}?`)) {
      return;
    }
    setError(null);
    try {
      await api(`/api/categories/${category.id}`, {
        method: "DELETE",
        body: JSON.stringify(reassignCategoryId ? { reassignCategoryId } : {}),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete the category.");
    }
  }

  return (
    <section className="pt-8">
      <h1 className="font-serif text-4xl text-ink">Categories</h1>
      <p className="mt-3 max-w-xl text-ink/80">
        Seeded categories are shared names the model can use. Rename or recolor them here. A category you add
        belongs to your account.
      </p>

      <form className="mt-8 grid max-w-xl gap-4 border border-line bg-white/40 p-4 sm:grid-cols-[1fr_auto_auto]" onSubmit={createCategory}>
        <label className="block text-sm">
          Name
          <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="block text-sm">
          Color
          <input className={`${inputClass} h-11`} type="color" value={color} onChange={(event) => setColor(event.target.value)} />
        </label>
        <button className="self-end bg-ink px-4 py-2 text-paper" type="submit">
          Add category
        </button>
      </form>

      {error ? (
        <p className="mt-4 text-sm" role="alert">
          {error}
        </p>
      ) : null}

      <ul className="mt-8 divide-y divide-line border-t border-line">
        {categories.map((category) => (
          <CategoryEditor
            key={category.id}
            category={category}
            categories={categories}
            draft={drafts[category.id] ?? { name: category.name, color: category.color ?? "#8d5a32" }}
            onDraft={(draft) => setDrafts((current) => ({ ...current, [category.id]: draft }))}
            onSave={() => void save(category)}
            onDelete={(reassignCategoryId) => void remove(category, reassignCategoryId)}
          />
        ))}
      </ul>
    </section>
  );
}

function CategoryEditor({
  category,
  categories,
  draft,
  onDraft,
  onSave,
  onDelete,
}: {
  category: CategoryRow;
  categories: CategoryRow[];
  draft: { name: string; color: string };
  onDraft: (draft: { name: string; color: string }) => void;
  onSave: () => void;
  onDelete: (reassignCategoryId: string) => void;
}) {
  const [reassignCategoryId, setReassignCategoryId] = useState("");

  return (
    <li className="grid gap-3 py-4 sm:grid-cols-[auto_1fr_auto_auto] sm:items-end">
      <input
        aria-label={`${category.name} color`}
        className="h-11 w-14 border border-line bg-white/70"
        type="color"
        value={draft.color}
        onChange={(event) => onDraft({ ...draft, color: event.target.value })}
      />
      <label className="block text-sm">
        {category.isSystem ? "Seeded" : "Yours"}
        <input
          aria-label={`${category.name} name`}
          className={inputClass}
          value={draft.name}
          onChange={(event) => onDraft({ ...draft, name: event.target.value })}
          required
        />
      </label>
      <button className="bg-ink px-4 py-2 text-paper" type="button" onClick={onSave}>
        Save
      </button>
      {category.isSystem ? null : (
        <div className="flex gap-2">
          <select
            aria-label={`Move ${category.name} transactions`}
            className="border border-line bg-white/70 px-2 py-2"
            value={reassignCategoryId}
            onChange={(event) => setReassignCategoryId(event.target.value)}
          >
            <option value="">Move transactions…</option>
            {categories
              .filter((item) => item.id !== category.id)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
          <button className="underline" type="button" onClick={() => onDelete(reassignCategoryId)}>
            Delete
          </button>
        </div>
      )}
    </li>
  );
}

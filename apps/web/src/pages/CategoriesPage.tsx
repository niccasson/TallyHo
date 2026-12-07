import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client.ts";

type CategoryRow = {
  id: string;
  name: string;
  color: string | null;
  isSystem: boolean;
};

const inputClass = "control w-full";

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
    <div className="flex flex-col gap-6">
      <div>
        <div className="mb-2 text-xs font-semibold text-primary">Your workspace</div>
        <h1 className="text-3xl font-semibold tracking-tight">Categories</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Seeded categories are shared names the model can use. Rename or recolor them here. A category you add belongs to your account.
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_1.8fr]">
      <form className="card flex flex-col gap-4 p-6" onSubmit={createCategory}>
        <div>
          <h2 className="font-semibold">Add a category</h2>
          <p className="mt-1 text-xs text-muted-foreground">Choose a name and a color.</p>
        </div>
        <label className="label">
          Name
          <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="label">
          Color
          <input className={`${inputClass} h-11`} type="color" value={color} onChange={(event) => setColor(event.target.value)} />
        </label>
        <button className="primary-button self-start" type="submit">
          Add category
        </button>
      </form>
      <section className="card p-6">
        <h2 className="font-semibold">Your categories</h2>
        <p className="mt-1 text-xs text-muted-foreground">Colors are used throughout your reports.</p>

      {error ? (
        <p className="mt-4 text-sm" role="alert">
          {error}
        </p>
      ) : null}

      <ul className="mt-2">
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
      <p className="mt-3 text-xs text-muted-foreground">Seeded categories stay in the list. Rename or recolor them instead.</p>
      </section>
      </div>
    </div>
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
    <li className="grid gap-3 border-b border-border py-4 last:border-0 sm:grid-cols-[auto_1fr_auto_auto] sm:items-end">
      <input
        aria-label={`${category.name} color`}
        className="control h-11 w-14"
        type="color"
        value={draft.color}
        onChange={(event) => onDraft({ ...draft, color: event.target.value })}
      />
      <label className="label">
        {category.isSystem ? "Seeded" : "Yours"}
        <input
          aria-label={`${category.name} name`}
          className={inputClass}
          value={draft.name}
          onChange={(event) => onDraft({ ...draft, name: event.target.value })}
          required
        />
      </label>
      <button className="primary-button" type="button" onClick={onSave}>
        Save
      </button>
      {category.isSystem ? null : (
        <div className="flex gap-2">
          <select
            aria-label={`Move ${category.name} transactions`}
            className="control"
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
          <button className="text-xs text-muted-foreground" type="button" onClick={() => onDelete(reassignCategoryId)}>
            Delete
          </button>
        </div>
      )}
    </li>
  );
}

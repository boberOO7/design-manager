export const previewGroups = [
  {
    label: "Основні макети",
    items: [
      { file: "calendar-day.html", label: "Календар дня · фінальний макет" },
      { file: "day.html", label: "Хронологія · звичайний день" },
      { file: "dial.html", label: "Циферблат" },
    ],
  },
  {
    label: "Попередні варіанти",
    items: [
      { file: "busy-day.html", label: "Хронологія · завантажений день" },
      { file: "sequence.html", label: "День по кроках" },
      { file: "lanes.html", label: "Доріжки робіт" },
      { file: "ledger.html", label: "Картка роботи" },
      { file: "chronology.html", label: "Хронологія · перша версія" },
      { file: "journal.html", label: "Журнал робіт" },
      { file: "index.html", label: "Початковий огляд модалки" },
    ],
  },
];

export const previews = previewGroups.flatMap(group => group.items);

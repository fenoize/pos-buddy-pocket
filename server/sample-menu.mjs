// Menú de ejemplo para la primera ejecución. Se reemplaza desde Admin → Menú.
export function sampleMenu() {
  const quitar = (id, name) => ({ id, name, type: 'quitar', price: 0 })
  const agregar = (id, name, price) => ({ id, name, type: 'agregar', price })
  const burgerMods = (p) => [
    quitar(`${p}-q1`, 'Sin cebolla'),
    quitar(`${p}-q2`, 'Sin pepinillos'),
    quitar(`${p}-q3`, 'Sin salsa'),
    agregar(`${p}-a1`, 'Extra queso', 1000),
    agregar(`${p}-a2`, 'Extra tocino', 1500),
    agregar(`${p}-a3`, 'Doble carne', 3000),
  ]
  return {
    eventName: 'Evento Pagano\'s',
    updatedAt: new Date().toISOString(),
    categories: [
      { id: 'cat-burger', name: 'Hamburguesas', sort: 1 },
      { id: 'cat-side', name: 'Acompañamientos', sort: 2 },
      { id: 'cat-drink', name: 'Bebidas', sort: 3 },
    ],
    products: [
      { id: 'p-clasica', name: 'Clásica', categoryId: 'cat-burger', price: 7990, active: true, sort: 1, modifiers: burgerMods('clasica') },
      { id: 'p-cheese', name: 'Cheese Bacon', categoryId: 'cat-burger', price: 8990, active: true, sort: 2, modifiers: burgerMods('cheese') },
      { id: 'p-veggie', name: 'Veggie', categoryId: 'cat-burger', price: 8490, active: true, sort: 3, modifiers: burgerMods('veggie') },
      { id: 'p-papas', name: 'Papas fritas', categoryId: 'cat-side', price: 3490, active: true, sort: 1, modifiers: [agregar('papas-a1', 'Cheddar', 1000)] },
      { id: 'p-aros', name: 'Aros de cebolla', categoryId: 'cat-side', price: 3990, active: true, sort: 2, modifiers: [] },
      { id: 'p-bebida', name: 'Bebida lata', categoryId: 'cat-drink', price: 1990, active: true, sort: 1, modifiers: [] },
      { id: 'p-agua', name: 'Agua', categoryId: 'cat-drink', price: 1500, active: true, sort: 2, modifiers: [] },
      { id: 'p-cerveza', name: 'Cerveza', categoryId: 'cat-drink', price: 3500, active: true, sort: 3, modifiers: [] },
    ],
  }
}

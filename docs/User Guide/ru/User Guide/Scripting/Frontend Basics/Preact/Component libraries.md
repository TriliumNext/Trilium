# Библиотеки компонентов
Используя концепцию <a class="reference-link" href="../../Common%20concepts/Script%20bundles.md">пакетов скриптов</a>, можно создавать компоненты, которые используются совместно в нескольких виджетах или <a class="reference-link" href="../../../Note%20Types/Render%20Note.md">заметках рендеринга</a>.

## Экспорт одного компонента

Обычно это полезно для крупных компонентов.

Вот пример иерархии дочерних заметок с использованием <a class="reference-link" href="../../../Note%20Types/Render%20Note.md">заметки рендеринга</a>: 

*   _My render note_  
    Тип заметки: Render Note (Заметка рендеринга)  
    Укажите связь `~renderNote` на дочернюю заметку (_Render note with subcomponents_)
    *   _Render note with subcomponents_  
        Тип: JSX
        
        ```jsx
        export default function() {
            return (
                <MyComponent name="Trilium" count={3} />
            );
        }
        ```
        
        *   _MyComponent_  
            Тип: Код / JSX
            
            ```jsx
            export default function MyComponent({ name, count }) {
                return <p>Hi {name}, you have {count} new notes.</p>;
            }
            ```

## Передача аргументов

Аргументы передают компоненту в виде атрибутов (props), а не как аргументы функции. Компонент получает один объект, в котором каждому атрибуту соответствует отдельное свойство. Поэтому в примере выше объект разбирается с помощью деструктуризации `{ name, count }`. Строки можно заключать в кавычки, а остальные значения (числа, объекты, функции) указывают в фигурных скобках.

> [!NOTE]
> При отрисовке Preact сам вызывает компонент. Если вызвать его как обычную функцию, например `MyComponent("Trilium", 3)`, вместо объекта props он получит строку `"Trilium"` и на экране ничего не появится. Компонент должен возвращать непосредственно JSX, а не `Promise` или HTML-строку. Для отображения данных, которые загружаются асинхронно, храните их с помощью `useState` и загружайте в `useEffect` (см. раздел <a class="reference-link" href="Hooks.md">Хуки</a>).

## Несколько компонентов в одной заметке

Чтобы экспортировать несколько компонентов, используйте ключевое слово `export` перед каждым функциональным компонентом.

Вот как может выглядеть подзаметка с названием `MyComponents`:

```jsx
export function MyFirstComponent() {
    return <p>First</p>;
}

export function MySecondComponent() {
    return <p>Bar</p>;
}
```

Затем в родительской заметке:

```jsx
const { MyFirstComponent, MySecondComponent } = MyComponents;

export default function() {
    return (
        <>
            <MyFirstComponent />
            <MySecondComponent />
        </>
    );
}
```

В качестве альтернативы компоненты можно использовать напрямую, без предварительного присваивания в `const`:

```jsx
<MyComponents.MyFirstComponent />
<MyComponents.MySecondComponent />
```

В обоих случаях атрибуты передают одинаково, например `<MyComponents.MyFirstComponent title="Hello" />`.
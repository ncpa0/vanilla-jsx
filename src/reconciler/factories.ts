import { InteractionInterface, Primitive } from "../dom/interaction-interface";
import {
  ClassName,
  ClassNameDict,
  PrimitiveClassNames,
  StyleDict,
} from "../jsx-namespace/jsx.types";
import {
  SignalProxyListenerRef,
  SignalsReg,
  sigProxy,
} from "../sig-proxy/_proxy";
import { VSignal } from "../signals/signal";
import { isArray, MaybeArray } from "./utils";

function isPrimitvie(v: any): v is Primitive {
  const typ = typeof v;
  return (
    typ === "string" || typ === "number" || typ === "bigint"
    || typ === "boolean" || typ === "undefined" || v === null
  );
}

export class BindingFactories<
  Element extends object,
  TextElement extends { textContent: string | null },
  FragmentElement extends object,
  Ev extends Event,
> {
  constructor(
    private dom: InteractionInterface<
      Element,
      TextElement,
      FragmentElement,
      Ev
    >,
  ) {}

  private primitiveToTextNode(p: Primitive): TextElement {
    if (typeof p === "boolean") {
      return this.dom.createText("");
    }
    return this.dom.createText(String(p));
  }

  private flattenFragments(
    arr: Array<
      MaybeArray<
        Element | TextElement | FragmentElement | Primitive | undefined
      >
    >,
  ): Array<Element | TextElement | undefined> {
    return arr.flatMap((elem) => {
      if (Array.isArray(elem)) {
        return this.flattenFragments(elem);
      }
      if (this.dom.isFragment(elem)) {
        return this.flattenFragments(this.dom.getFragmentChildren(elem));
      }
      if (isPrimitvie(elem)) {
        return this.primitiveToTextNode(elem);
      }
      return elem;
    });
  }

  private setClassName(elem: Element, value: ClassName) {
    switch (typeof value) {
      case "string":
        this.dom.setClass(elem, value);
        return;
      case "number":
        this.dom.setClass(elem, String(value));
        return;
      case "object":
        if (value == null) {
          this.dom.setClass(elem, "");
          return;
        }

        // case: "Array"
        if (isArray(value)) {
          const arr = value.flat(5);

          this.dom.setClass(elem, "");
          for (let i = 0; i < arr.length; i++) {
            const entry = arr[i];
            switch (typeof entry) {
              case "string":
                this.dom.addClassName(elem, entry);
                break;
              case "number":
                this.dom.addClassName(elem, String(entry));
                break;
              case "object":
                if (entry == null) {
                  continue;
                }

                // case: "Signal"
                if (SignalsReg.isSignal(entry)) {
                  const signal = sigProxy(entry);
                  signal.bindTo(elem, this.createSimpleClassNameBinding());
                  continue;
                }

                // case: "strigifyiable object"
                if (Symbol.toPrimitive in entry) {
                  this.dom.addClassName(
                    elem,
                    String(entry[Symbol.toPrimitive]()),
                  );
                  continue;
                }

                // case: Record<string, boolean | Signal<boolean>>
                const entries = Object.entries(entry);
                for (const [cname, condition] of entries) {
                  const setCname = this.createConditionalClassNameBinding(
                    cname,
                  );
                  if (
                    typeof condition === "object"
                    && SignalsReg.isSignal(condition)
                  ) {
                    const signal = sigProxy(condition);
                    signal.bindTo(elem, setCname);
                  } else {
                    setCname(elem, condition);
                  }
                }

                break;
              case "boolean":
              case "undefined":
                // no-op
                break;
              default:
                console.warn("unsupported value used as class name:", entry);
            }
          }
          return;
        }

        // case: "Signal"
        if (SignalsReg.isSignal(value)) {
          const signal = sigProxy(value);
          signal.bindTo(elem, this.setClassName.bind(this));
          return;
        }

        // case: "strigifyiable object"
        if (Symbol.toPrimitive in value) {
          this.dom.setClass(elem, String(String(value[Symbol.toPrimitive]())));
          return;
        }

        // case: Record<string, boolean | Signal<boolean>>
        const entries = Object.entries(value);
        this.dom.setClass(elem, "");
        for (const [cname, condition] of entries) {
          const setCname = this.createConditionalClassNameBinding(cname);
          if (typeof condition === "object" && SignalsReg.isSignal(condition)) {
            const signal = sigProxy(condition);
            signal.bindTo(elem, setCname);
          } else {
            setCname(elem, condition);
          }
        }
    }
  }

  public createChildBinding(
    lastNodeRef: WeakRef<TextElement | Element>,
    rest: WeakRef<TextElement | Element>[] = [],
  ) {
    return (
      _: Element,
      value: MaybeArray<
        TextElement | Element | FragmentElement | Primitive | undefined
      >,
      sigRef?: SignalProxyListenerRef,
    ) => {
      const lastNode = lastNodeRef?.deref();
      if (!lastNode) {
        return sigRef?.detach();
      }

      if (rest.length > 0) {
        for (const ref of rest) {
          const node = ref.deref();
          if (node) {
            this.dom.remove(node);
          }
        }
        rest.splice(0, rest.length);
      }

      if (isPrimitvie(value) && value != null && value !== false) {
        const tnode = this.primitiveToTextNode(value);
        if (this.dom.isText(lastNode)) {
          this.dom.setText(lastNode, tnode.textContent);
        } else {
          this.dom.replace(lastNode, tnode);
          lastNodeRef = new WeakRef(tnode);
        }
      } else if (value) {
        if (this.dom.isFragment(value)) {
          value = this.dom.getFragmentChildren(value);
        }

        if (Array.isArray(value)) {
          const elements = this.flattenFragments(value);
          const [firstNode] = elements;
          if (firstNode) {
            if (firstNode === lastNode) {
              let insertAfter = firstNode;
              for (let i = 1; i < elements.length; i++) {
                const node: TextElement | Element | undefined = elements[i];
                if (node) {
                  this.dom.insertAfter(node, insertAfter);
                  rest.push(new WeakRef(node));
                  insertAfter = node;
                }
              }
            } else {
              const fragment = this.dom.createFragment();
              this.dom.append(fragment, firstNode);
              lastNodeRef = new WeakRef(firstNode);

              for (let i = 1; i < elements.length; i++) {
                const node: TextElement | Element | undefined = elements[i];
                if (node) {
                  this.dom.append(fragment, node);
                  rest.push(new WeakRef(node));
                }
              }

              this.dom.replace(lastNode, fragment);
            }
          } else {
            const emptyNode = this.dom.createText("");
            this.dom.replace(lastNode, emptyNode);
            lastNodeRef = new WeakRef(emptyNode);
          }
        } else {
          if (value !== lastNode) {
            this.dom.replace(lastNode, value);
            lastNodeRef = new WeakRef(value);
          }
        }
      } else {
        const emptyNode = this.dom.createText("");
        this.dom.replace(lastNode, emptyNode);
        lastNodeRef = new WeakRef(emptyNode);
      }
    };
  }

  public createEventBinding(eventName: string) {
    let prevListener: (e: Ev) => void;
    return (elem: Element, fn: (ev: Ev) => void) => {
      if (prevListener) {
        this.dom.off(elem, eventName, prevListener);
      }
      if (fn == null) {
        return;
      }
      this.dom.on(elem, eventName, fn);
      prevListener = fn;
    };
  }

  public createSimpleClassNameBinding() {
    let lastNames: string = "";
    return (
      elem: Element,
      cname: PrimitiveClassNames | ClassNameDict,
    ) => {
      this.dom.removeClassName(elem, lastNames);
      switch (typeof cname) {
        case "string":
          this.dom.addClassName(elem, cname);
          lastNames = cname;
          break;
        case "number":
          const name = String(cname);
          this.dom.addClassName(elem, name);
          lastNames = name;
          break;
        case "object":
          if (cname == null) {
            break;
          }

          if (Symbol.toPrimitive in cname) {
            const name = String(cname);
            this.dom.addClassName(elem, name);
            lastNames = name;
            break;
          }

          if (isArray(cname)) {
            lastNames = "";
            break;
          }

          // case: Record<string, boolean | Signal<boolean>>
          const lastNamesArr: string[] = [];
          const entries = Object.entries(cname);
          for (const [cname, condition] of entries) {
            if (!!condition) {
              this.dom.addClassName(elem, cname);
              lastNamesArr.push(cname);
            } else {
              this.dom.removeClassName(elem, cname);
            }
          }
          lastNames = lastNamesArr.join(" ");
          break;
        case "boolean":
        case "undefined":
          // no-op
          break;
        default:
          lastNames = "";
      }
    };
  }

  public createConditionalClassNameBinding(cname: string) {
    return (elem: Element, condition: any) => {
      if (!!condition) {
        this.dom.addClassName(elem, cname);
      } else {
        this.dom.removeClassName(elem, cname);
      }
    };
  }

  public createDataBinding(dataName: string) {
    return (elem: Element, value: any) => {
      this.dom.setData(elem, dataName, value);
    };
  }

  public createStyleKeyBinding(stylekey: string) {
    return (elem: Element, value: string | undefined) => {
      this.dom.setStyle(elem, stylekey, value);
    };
  }

  public setStyle(
    elem: Element,
    value: Exclude<StyleDict, JSX.Signal<any>> | string | undefined,
  ) {
    if (typeof value !== "object") {
      this.dom.setAttributeOrProperty(elem, "style", value);
      return;
    }

    this.dom.clearStyle(elem);
    const entries = Object.entries(value);
    for (let i = 0; entries.length > i; i++) {
      const [key, v] = entries[i]!;
      if (SignalsReg.isSignal(v)) {
        const s = sigProxy(v);
        s.bindTo(elem, this.createStyleKeyBinding(key));
      } else {
        this.dom.setStyle(elem, key, v);
      }
    }
  }

  public setChecked(elem: Element, value?: boolean | string) {
    if (typeof value === "boolean") {
      this.dom.setProperty(elem, "checked", value);
    }
    if (typeof value === "string") {
      this.dom.setProperty(
        elem,
        "checked",
        value === "true" || value === "checked",
      );
    }
  }

  public createAttributeBinding(
    attributeName: string,
  ): (elem: Element, v: any) => void {
    if (attributeName === "class") {
      return this.setClassName.bind(this);
    }

    if (attributeName === "style") {
      return this.setStyle.bind(this);
    }

    if (attributeName === "checked") {
      return this.setChecked.bind(this);
    }

    if (attributeName.startsWith("data-")) {
      // data attributes can be set using the `dataset` Element property
      const dataName = attributeName.substring(5);
      return this.createDataBinding(dataName);
    }

    if (attributeName.startsWith("attribute:")) {
      const actualName = attributeName.substring(10);
      return (elem: Element, value: any) => {
        this.dom.setAttribute(elem, actualName, value);
      };
    }

    if (attributeName.startsWith("property:")) {
      const actualName = attributeName.substring(9);
      return (elem: Element, value: any) => {
        this.dom.setProperty(elem, actualName, value);
      };
    }

    return (elem: Element, value: any) => {
      this.dom.setAttributeOrProperty(elem, attributeName, value);
    };
  }

  public createInputBound(
    element: Element,
    boundSignal: VSignal<string | boolean>,
    isCheckbox: boolean,
  ) {
    if (isCheckbox) {
      this.createEventBinding("change")(element, (event) => {
        const target = event.target as HTMLInputElement;
        boundSignal.dispatch(target.checked);
      });

      sigProxy(boundSignal).bindTo(
        element,
        this.createAttributeBinding("checked"),
      );
    } else {
      this.createEventBinding("input")(element, (event) => {
        const target = event.target as HTMLInputElement;
        boundSignal.dispatch(target.value);
      });

      sigProxy(boundSignal).bindTo(
        element,
        this.createAttributeBinding("value"),
      );
    }
  }
}

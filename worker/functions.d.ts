declare module '../functions/*.js' {
  export const onRequest: ((context: unknown) => Response | Promise<Response>) | undefined;
  export const onRequestGet: ((context: unknown) => Response | Promise<Response>) | undefined;
  export const onRequestPost: ((context: unknown) => Response | Promise<Response>) | undefined;
  export const onRequestPut: ((context: unknown) => Response | Promise<Response>) | undefined;
  export const onRequestDelete: ((context: unknown) => Response | Promise<Response>) | undefined;
  export const onRequestOptions: ((context: unknown) => Response | Promise<Response>) | undefined;
  export const onRequestHead: ((context: unknown) => Response | Promise<Response>) | undefined;
}

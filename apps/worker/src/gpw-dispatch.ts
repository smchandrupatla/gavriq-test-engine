type Status={status:string;revision?:string|null;reason?:string};
/** Retry transport errors only. Explicit cancellation, malformed responses
 * and policy changes take effect immediately, including during a retry. */
export async function verifyDispatch(read:()=>Promise<Status|undefined>,revision:string|null,signal:AbortSignal,required=true,
  pause=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms))):Promise<'ready'|'cancelled'|{blocked:string}> {
  for (let attempt=0;attempt<3;attempt++) {
    if (signal.aborted) return 'cancelled';
    try {
      const state=await read();
      if (signal.aborted||state?.status==='cancelled') return 'cancelled';
      if (state?.status!=='running'||(state.revision ?? null)!==(revision ?? null))
        return {blocked:state?.reason||'GPW application context changed.'};
      return 'ready';
    } catch {
      // A background poll never authorizes dispatch. The mandatory check
      // before each case must obtain a fresh positive answer.
      if (!required) return 'ready';
      if (attempt<2) await pause(500*(attempt+1));
    }
  }
  return {blocked:'Unable to verify GPW application guidance.'};
}

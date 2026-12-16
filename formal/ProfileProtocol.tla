-------------------- MODULE ProfileProtocol --------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Revisions, Keys, Initial
VARIABLES active, complete, committed, base, state, effects
vars == <<active, complete, committed, base, state, effects>>
Init == /\ active = Initial
        /\ complete = {Initial}
        /\ committed = {Initial}
        /\ base = [r \in Revisions |-> Initial]
        /\ state = [k \in Keys |-> "new"]
        /\ effects = [k \in Keys |-> 0]
Stage(r) == /\ r \notin complete
            /\ complete' = complete \cup {r}
            /\ base' = [base EXCEPT ![r] = active]
            /\ UNCHANGED <<active, committed, state, effects>>
Publish(r) == /\ r \in complete \ committed
              /\ base[r] = active
              /\ active' = r
              /\ committed' = committed \cup {r}
              /\ UNCHANGED <<complete, base, state, effects>>
Rollback(r) == /\ r \in committed
               /\ r # active
               /\ active' = r
               /\ UNCHANGED <<complete, committed, base, state, effects>>
Reserve(k) == /\ state[k] = "new"
              /\ state' = [state EXCEPT ![k] = "pending"]
              /\ UNCHANGED <<active, complete, committed, base, effects>>
Apply(k) == /\ state[k] = "pending"
            /\ effects[k] = 0
            /\ effects' = [effects EXCEPT ![k] = 1]
            /\ UNCHANGED <<active, complete, committed, base, state>>
Finish(k) == /\ state[k] = "pending"
             /\ effects[k] = 1
             /\ state' = [state EXCEPT ![k] = "completed"]
             /\ UNCHANGED <<active, complete, committed, base, effects>>
Next == \/ \E r \in Revisions: Stage(r) \/ Publish(r) \/ Rollback(r)
        \/ \E k \in Keys: Reserve(k) \/ Apply(k) \/ Finish(k)
Spec == Init /\ [][Next]_vars
TypeOK == /\ active \in Revisions
          /\ complete \subseteq Revisions
          /\ committed \subseteq complete
          /\ base \in [Revisions -> Revisions]
          /\ state \in [Keys -> {"new","pending","completed"}]
          /\ effects \in [Keys -> 0..1]
Coherent == active \in committed
AtMostOnce == \A k \in Keys: effects[k] <= 1
CompletedApplied == \A k \in Keys: state[k] = "completed" => effects[k] = 1
=================================================================

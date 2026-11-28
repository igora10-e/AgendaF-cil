"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, can, dateTime, today } from "@/lib/api";
import type { Agenda, Appointment, Contract, Provider } from "@/lib/types";
import {
  Action,
  ApiForm,
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Pagination,
  num,
  str,
} from "./ui";
import { useWorkspace } from "./workspace";
import { ReviewForm, StartConversation } from "./marketplace";

function SlotPicker({
  providerId,
  serviceIds,
  day,
  onDay,
}: {
  providerId: number;
  serviceIds: number[];
  day: string;
  onDay: (day: string) => void;
}) {
  const q = useQuery({
    queryKey: ["slots", providerId, serviceIds.join(","), day],
    queryFn: () =>
      api<{ slots: string[] }>(
        `/booking/slots?providerId=${providerId}&serviceIds=${serviceIds.join(",")}&day=${day}`,
      ),
    enabled: !!day && !!serviceIds.length,
    staleTime: 0,
  });
  return (
    <>
      <Field label="Dia do atendimento">
        <input
          type="date"
          value={day}
          min={today()}
          onChange={(e) => onDay(e.target.value)}
          required
        />
      </Field>
      {day &&
        !!serviceIds.length &&
        (q.isPending ? (
          <Loading />
        ) : q.error ? (
          <ErrorNotice error={q.error} retry={() => q.refetch()} />
        ) : q.data.data.slots.length ? (
          <Field label="Horário disponível">
            <select
              name="startsAt"
              key={`${day}-${serviceIds.join(",")}`}
              required
              defaultValue=""
            >
              <option value="" disabled>
                Selecione um horário
              </option>
              {q.data.data.slots.map((slot) => (
                <option key={slot} value={slot}>
                  {dateTime(slot)}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className="notice">
            Não há horários disponíveis neste dia para a duração selecionada.
            Escolha outra data.
          </p>
        ))}
    </>
  );
}

function ContractBooking({
  contractId,
  slug,
}: {
  contractId: number;
  slug: string;
}) {
  const [serviceId, setServiceId] = useState("");
  const [day, setDay] = useState("");
  const [done, setDone] = useState(false);
  const q = useQuery({
    queryKey: ["public-provider", slug],
    queryFn: () => api<Provider>(`/providers/${encodeURIComponent(slug)}`),
  });
  const contract = useQuery({
    queryKey: [`/contracts/${contractId}`],
    queryFn: () => api<Contract>(`/contracts/${contractId}`),
  });
  if (q.isPending || contract.isPending) return <Loading />;
  if (q.error || contract.error)
    return <ErrorNotice error={q.error ?? contract.error} />;
  const p = q.data.data;
  const c = contract.data.data;
  if (p.id !== c.providerId || !["awarded", "in_progress"].includes(c.status))
    return (
      <ErrorNotice
        error={
          new Error("Esta contratação não está disponível para agendamento.")
        }
      />
    );
  if (done)
    return (
      <p className="notice success">
        Agendamento solicitado. Acompanhe a confirmação na sua agenda abaixo.
      </p>
    );
  return (
    <section className="panel">
      <h2>Agendar: {c.requestTitle}</h2>
      <p className="muted">
        Combine o dia com o profissional. O valor e as condições continuam sendo
        os do contrato aceito.
      </p>
      <ApiForm
        path="/appointments"
        idempotent
        submit="Solicitar agendamento"
        onSuccess={() => setDone(true)}
        build={(f) => {
          if (!str(f, "startsAt"))
            throw new Error("Selecione um horário disponível.");
          return {
            providerId: p.id,
            contractId,
            serviceIds: [num(f, "serviceId")],
            startsAt: str(f, "startsAt"),
            notes: str(f, "notes"),
          };
        }}
      >
        <Field label="Serviço de referência para a duração">
          <select
            name="serviceId"
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
            required
          >
            <option value="">Selecione o serviço</option>
            {p.services
              ?.filter((s) => s.active)
              .map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name} · {s.durationMinutes} min.
                </option>
              ))}
          </select>
        </Field>
        <SlotPicker
          providerId={p.id}
          serviceIds={serviceId ? [Number(serviceId)] : []}
          day={day}
          onDay={setDay}
        />
        <Field label="Observações (opcional)">
          <textarea name="notes" maxLength={500} />
        </Field>
      </ApiForm>
    </section>
  );
}

export function Appointments({
  professional = false,
}: {
  professional?: boolean;
}) {
  const { provider, providerId } = useWorkspace();
  const params = useSearchParams();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const path = `${professional ? `/providers/${providerId}/appointments` : "/appointments/mine"}?page=${page}${status ? `&status=${status}` : ""}`;
  const q = useQuery({
    queryKey: [path],
    queryFn: () => api<(Appointment & { contractId?: number })[]>(path),
    enabled: !professional || can(provider, "appointments"),
  });
  return (
    <>
      <PageTitle
        title={professional ? "Minha agenda" : "Agendamentos"}
        description="Horários organizados para você acompanhar cada atendimento."
      />
      {!professional &&
        params.get("contrato") &&
        params.get("profissional") && (
          <ContractBooking
            contractId={Number(params.get("contrato"))}
            slug={params.get("profissional")!}
          />
        )}
      <div className="filters">
        <Field label="Situação">
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Todos os atendimentos</option>
            <option value="pending">Aguardando confirmação</option>
            <option value="confirmed">Confirmados</option>
            <option value="completed">Concluídos</option>
            <option value="cancelled">Cancelados</option>
            <option value="absent">Ausências</option>
          </select>
        </Field>
      </div>
      {professional && !can(provider, "appointments") ? (
        <Empty title="Seu acesso não permite consultar os atendimentos" />
      ) : q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorNotice error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          {q.data.data.length ? (
            q.data.data.map((a) => (
              <AppointmentItem
                key={a.id}
                appointment={a}
                professional={professional}
              />
            ))
          ) : (
            <Empty title="Nenhum agendamento encontrado">
              <p>
                Após contratar um serviço, combine o horário com o profissional
                pela página da contratação.
              </p>
              <Link className="text-link" href="/painel/contratos">
                Ver contratações
              </Link>
            </Empty>
          )}
          <Pagination meta={q.data.meta} page={page} onChange={setPage} />
        </>
      )}
    </>
  );
}

function AppointmentItem({
  appointment: a,
  professional,
}: {
  appointment: Appointment & { contractId?: number };
  professional: boolean;
}) {
  const [day, setDay] = useState("");
  const active = ["pending", "confirmed"].includes(a.status);
  return (
    <article className="panel">
      <div className="section-head" style={{ marginTop: 0 }}>
        <div>
          <h2>{a.services.map((s) => s.name).join(", ")}</h2>
          <p className="muted">
            {dateTime(a.startsAt)} ·{" "}
            {professional ? a.client.name : a.provider?.name}
          </p>
        </div>
        <Badge status={a.status} />
      </div>
      {a.notes && <p className="prose">{a.notes}</p>}
      {a.contractId && (
        <p>
          <Link
            href={`/painel/contratos/${a.contractId}`}
            className="text-link"
          >
            Acompanhar e concluir pelo contrato #{a.contractId}
          </Link>
        </p>
      )}
      <div className="row-actions">
        <StartConversation providerId={a.providerId} appointmentId={a.id} />
        {professional && a.status === "pending" && (
          <>
            <Action path={`/appointments/${a.id}/confirm`}>Confirmar</Action>
            <Action
              path={`/appointments/${a.id}/decline`}
              body={{ reason: "Indisponibilidade para o atendimento" }}
              confirm="Recusar este horário?"
            >
              Recusar
            </Action>
          </>
        )}
        {professional && a.status === "confirmed" && (
          <>
            {!a.contractId && (
              <Action
                path={`/appointments/${a.id}/complete`}
                confirm="Confirmar a conclusão deste atendimento?"
              >
                Concluir atendimento
              </Action>
            )}
            <Action
              path={`/appointments/${a.id}/no-show`}
              confirm="Registrar ausência do cliente?"
            >
              Registrar ausência
            </Action>
          </>
        )}
      </div>
      {active && (
        <details style={{ marginTop: 20 }}>
          <summary>Reagendar ou cancelar</summary>
          <ApiForm
            path={`/appointments/${a.id}/reschedule`}
            submit="Confirmar reagendamento"
            build={(f) => {
              if (!str(f, "startsAt"))
                throw new Error("Selecione o novo horário.");
              return { startsAt: str(f, "startsAt") };
            }}
          >
            <SlotPicker
              providerId={a.providerId}
              serviceIds={a.services.map((s) => s.id)}
              day={day}
              onDay={setDay}
            />
          </ApiForm>
          <p className="muted text-sm">
            O cliente pode reagendar ou cancelar até 3 horas antes. As regras de
            disponibilidade são verificadas na confirmação.
          </p>
          <Action
            path={`/appointments/${a.id}/cancel`}
            body={{ reason: "Cancelado pelo participante" }}
            confirm="Cancelar este agendamento?"
          >
            Cancelar agendamento
          </Action>
        </details>
      )}
      {!professional && a.status === "completed" && !a.contractId && (
        <details style={{ marginTop: 20 }}>
          <summary>Avaliar atendimento</summary>
          <ReviewForm appointmentId={a.id} />
        </details>
      )}
    </article>
  );
}

export function ScheduleEditor() {
  const { provider, providerId } = useWorkspace();
  const [selected, setSelected] = useState<number>();
  const agendas = useQuery({
    queryKey: ["agendas", providerId],
    queryFn: () => api<Agenda[]>(`/providers/${providerId}/agendas`),
    enabled: !!providerId,
  });
  const agenda =
    agendas.data?.data.find((a) => a.id === selected) ?? agendas.data?.data[0];
  const blocks = useQuery({
    queryKey: ["blocks", agenda?.id],
    queryFn: () =>
      api<{ id: number; startsAt: string; endsAt: string; reason: string }[]>(
        `/agendas/${agenda!.id}/blocks`,
      ),
    enabled: !!agenda,
  });
  if (!can(provider, "agenda")) return null;
  return (
    <>
      <div className="section-head">
        <h2 className="section-title">Jornada e disponibilidade</h2>
      </div>
      {agendas.isPending ? (
        <Loading />
      ) : agendas.error ? (
        <ErrorNotice error={agendas.error} />
      ) : (
        agenda && (
          <>
            <Field label="Agenda">
              <select
                value={agenda.id}
                onChange={(e) => setSelected(Number(e.target.value))}
              >
                {agendas.data.data.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <section className="panel">
              <ApiForm
                key={`${agenda.id}-${JSON.stringify(agenda.schedule)}`}
                path={`/agendas/${agenda.id}/schedule`}
                method="PUT"
                submit="Salvar jornada"
                build={(f) => ({
                  days: agenda.schedule.map((_, i) => ({
                    enabled: f.get(`enabled-${i}`) === "on",
                    start: str(f, `start-${i}`),
                    end: str(f, `end-${i}`),
                    has_break: f.get(`break-${i}`) === "on",
                    break_start: str(f, `break-start-${i}`),
                    break_end: str(f, `break-end-${i}`),
                  })),
                })}
              >
                {agenda.schedule.map((d, i) => (
                  <div key={i}>
                    <div className="schedule-row">
                      <label className="check">
                        <input
                          type="checkbox"
                          name={`enabled-${i}`}
                          defaultChecked={d.enabled}
                        />
                        {
                          [
                            "Segunda",
                            "Terça",
                            "Quarta",
                            "Quinta",
                            "Sexta",
                            "Sábado",
                            "Domingo",
                          ][i]
                        }
                      </label>
                      <Field label="Início">
                        <input
                          type="time"
                          name={`start-${i}`}
                          step="900"
                          defaultValue={d.start}
                          required
                        />
                      </Field>
                      <Field label="Fim">
                        <input
                          type="time"
                          name={`end-${i}`}
                          step="900"
                          defaultValue={d.end}
                          required
                        />
                      </Field>
                    </div>
                    <details>
                      <summary className="muted text-sm">Intervalo</summary>
                      <label className="check">
                        <input
                          type="checkbox"
                          name={`break-${i}`}
                          defaultChecked={d.has_break}
                        />
                        Tem intervalo
                      </label>
                      <div className="two-col">
                        <Field label="Início do intervalo">
                          <input
                            type="time"
                            name={`break-start-${i}`}
                            step="900"
                            defaultValue={d.break_start}
                            required
                          />
                        </Field>
                        <Field label="Fim do intervalo">
                          <input
                            type="time"
                            name={`break-end-${i}`}
                            step="900"
                            defaultValue={d.break_end}
                            required
                          />
                        </Field>
                      </div>
                    </details>
                  </div>
                ))}
              </ApiForm>
            </section>
            <section className="panel">
              <h2>Bloqueios da agenda</h2>
              {blocks.error && <ErrorNotice error={blocks.error} />}
              {blocks.data?.data.map((b) => (
                <div className="list-row" key={b.id}>
                  <div>
                    <h3>{b.reason}</h3>
                    <p>
                      {dateTime(b.startsAt)} até {dateTime(b.endsAt)}
                    </p>
                  </div>
                  <Action
                    path={`/agendas/${agenda.id}/blocks/${b.id}`}
                    method="DELETE"
                    confirm="Remover este bloqueio?"
                  >
                    Remover
                  </Action>
                </div>
              ))}
              <details>
                <summary>Adicionar bloqueio, férias ou feriado</summary>
                <ApiForm
                  path={`/agendas/${agenda.id}/blocks`}
                  submit="Bloquear período"
                  build={(f) => ({
                    startsAt: new Date(
                      `${str(f, "start")}:00-03:00`,
                    ).toISOString(),
                    endsAt: new Date(`${str(f, "end")}:00-03:00`).toISOString(),
                    reason: str(f, "reason"),
                    kind: str(f, "kind"),
                  })}
                >
                  <p className="muted text-sm">
                    Horários no fuso de Brasília (America/Sao_Paulo).
                  </p>
                  <div className="two-col">
                    <Field label="Início">
                      <input
                        type="datetime-local"
                        name="start"
                        step="900"
                        required
                      />
                    </Field>
                    <Field label="Fim">
                      <input
                        type="datetime-local"
                        name="end"
                        step="900"
                        required
                      />
                    </Field>
                  </div>
                  <Field label="Tipo">
                    <select name="kind">
                      <option value="block">Bloqueio</option>
                      <option value="vacation">Férias</option>
                      <option value="holiday">Feriado</option>
                    </select>
                  </Field>
                  <Field label="Motivo">
                    <input
                      name="reason"
                      minLength={2}
                      maxLength={100}
                      required
                    />
                  </Field>
                </ApiForm>
              </details>
            </section>
          </>
        )
      )}
    </>
  );
}
